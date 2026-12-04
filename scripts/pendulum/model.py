"""Double inverted pendulum on a cart: the model the site's demo runs.

State s = [x, th1, th2, xd, w1, w2]. Angles are absolute and measured from
upright (0 = straight up, pi = hanging down). Point masses at the link ends,
massless links. Input u = horizontal force on the cart, |u| <= F_MAX.
assets/pendulum.js implements the same equations, step and limits: keep the
two in step.
"""
import numpy as np

M, M1, M2 = 1.0, 0.4, 0.4       # cart, bob 1, bob 2 [kg]
L1, L2 = 0.5, 0.5               # link lengths [m]
G = 9.81
B_CART, B_JOINT = 0.5, 0.002    # viscous friction: cart [N s/m], joints [N m s/rad]
F_MAX = 40.0                    # motor force limit [N]
RAIL = 1.6                      # cart travel is +-RAIL [m]
K_WALL, C_WALL = 4000.0, 60.0   # end-stop spring and damper
DT = 1.0 / 240.0                # physics step [s]


def deriv(s, u):
    x, t1, t2, xd, w1, w2 = s
    c1, s1, c2, s2 = np.cos(t1), np.sin(t1), np.cos(t2), np.sin(t2)
    c12, s12 = np.cos(t1 - t2), np.sin(t1 - t2)
    a = M1 + M2
    # end stops
    wall = 0.0
    if x > RAIL:
        wall = -K_WALL * (x - RAIL) - C_WALL * max(xd, 0.0)
    elif x < -RAIL:
        wall = -K_WALL * (x + RAIL) - C_WALL * min(xd, 0.0)
    Mm = np.array([
        [M + a, a * L1 * c1, M2 * L2 * c2],
        [a * L1 * c1, a * L1 * L1, M2 * L1 * L2 * c12],
        [M2 * L2 * c2, M2 * L1 * L2 * c12, M2 * L2 * L2],
    ])
    f = np.array([
        u + wall - B_CART * xd + a * L1 * s1 * w1 * w1 + M2 * L2 * s2 * w2 * w2,
        -M2 * L1 * L2 * s12 * w2 * w2 + a * G * L1 * s1 - B_JOINT * (w1 - 0) - B_JOINT * (w1 - w2),
        M2 * L1 * L2 * s12 * w1 * w1 + M2 * G * L2 * s2 - B_JOINT * (w2 - w1),
    ])
    acc = np.linalg.solve(Mm, f)
    return np.array([xd, w1, w2, acc[0], acc[1], acc[2]])


def step(s, u):
    u = float(np.clip(u, -F_MAX, F_MAX))
    k1 = deriv(s, u)
    k2 = deriv(s + 0.5 * DT * k1, u)
    k3 = deriv(s + 0.5 * DT * k2, u)
    k4 = deriv(s + DT * k3, u)
    return s + DT / 6.0 * (k1 + 2 * k2 + 2 * k3 + k4)


def wrap(a):
    return (a + np.pi) % (2 * np.pi) - np.pi


def lqr_gain(Q=None, R=None):
    from scipy.linalg import solve_continuous_are
    eps = 1e-6
    s0 = np.zeros(6)
    A = np.zeros((6, 6))
    for i in range(6):
        d = np.zeros(6); d[i] = eps
        A[:, i] = (deriv(s0 + d, 0) - deriv(s0 - d, 0)) / (2 * eps)
    Bm = ((deriv(s0, eps) - deriv(s0, -eps)) / (2 * eps)).reshape(6, 1)
    if Q is None:
        # chosen by a search over weights, scored on recovery from realistic arrivals
        Q = np.diag([5.0, 50.0, 50.0, 1.0, 10.0, 10.0])
    if R is None:
        R = np.array([[0.01]])
    P = solve_continuous_are(A, Bm, Q, R)
    K = np.linalg.solve(R, Bm.T @ P)
    lqr_gain.P = P          # cost-to-go matrix: V(e) = e^T P e, used for the hand-off
    return K.ravel(), A, Bm


def lqr_u(K, s):
    e = np.array([s[0], wrap(s[1]), wrap(s[2]), s[3], s[4], s[5]])
    return -float(K @ e)
