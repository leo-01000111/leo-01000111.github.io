"""Train the swing-up network for the site's pendulum demo (PPO, batched torch sim).

The network only has to bring the pendulum near upright: inside the catch zone
the LQR takes over, the same way assets/pendulum.js switches. Writes policy.json.
Run:  python train.py [iterations]
"""
import json, math, sys, time
import numpy as np
import torch, torch.nn as nn
import model as m

torch.set_num_threads(8)
dev = "cpu"
T = torch.float32
SUB = 4                         # physics steps per decision (60 Hz control)
H = 24                          # policy hidden width (drawn on the site)
N_ENV, ROLL, EP_LEN = 2048, 64, 420
K = torch.tensor(m.lqr_gain()[0], dtype=T)
P = torch.tensor(m.lqr_gain.P, dtype=T)
# Hand-off to the LQR by prediction: near the top, simulate the saturated LQR
# CHECK_S seconds ahead (step CHECK_DT). It takes over only if that run settles
# (V = e^T P e below V_SETTLE, cart clear of the stops), and lets go again when
# the same check fails. V_SETTLE is measured by calibrate(). States with
# V above V_GATE are never checked (cheap pre-filter).
V_SETTLE = None
V_GATE, CHECK_S, CHECK_DT = 150.0, 2.0, 1 / 60
CHECK_EVERY = 4                  # decisions between checks (15 Hz)
_tick = [0]


def wrap(a):
    return torch.remainder(a + math.pi, 2 * math.pi) - math.pi


def deriv(s, u):
    x, t1, t2, xd, w1, w2 = s.unbind(1)
    c1, s1, c2, s2 = torch.cos(t1), torch.sin(t1), torch.cos(t2), torch.sin(t2)
    c12, s12 = torch.cos(t1 - t2), torch.sin(t1 - t2)
    a = m.M1 + m.M2
    wall = torch.where(x > m.RAIL, -m.K_WALL * (x - m.RAIL) - m.C_WALL * xd.clamp(min=0),
           torch.where(x < -m.RAIL, -m.K_WALL * (x + m.RAIL) - m.C_WALL * xd.clamp(max=0), torch.zeros_like(x)))
    a11 = torch.full_like(x, m.M + a); a12 = a * m.L1 * c1; a13 = m.M2 * m.L2 * c2
    a22 = torch.full_like(x, a * m.L1 ** 2); a23 = m.M2 * m.L1 * m.L2 * c12; a33 = torch.full_like(x, m.M2 * m.L2 ** 2)
    f1 = u + wall - m.B_CART * xd + a * m.L1 * s1 * w1 * w1 + m.M2 * m.L2 * s2 * w2 * w2
    f2 = -m.M2 * m.L1 * m.L2 * s12 * w2 * w2 + a * m.G * m.L1 * s1 - m.B_JOINT * w1 - m.B_JOINT * (w1 - w2)
    f3 = m.M2 * m.L1 * m.L2 * s12 * w1 * w1 + m.M2 * m.G * m.L2 * s2 - m.B_JOINT * (w2 - w1)
    # symmetric 3x3 solve by cofactors
    c11 = a22 * a33 - a23 * a23; c12_ = a13 * a23 - a12 * a33; c13 = a12 * a23 - a13 * a22
    c22 = a11 * a33 - a13 * a13; c23 = a12 * a13 - a11 * a23; c33 = a11 * a22 - a12 * a12
    det = a11 * c11 + a12 * c12_ + a13 * c13
    xdd = (c11 * f1 + c12_ * f2 + c13 * f3) / det
    t1dd = (c12_ * f1 + c22 * f2 + c23 * f3) / det
    t2dd = (c13 * f1 + c23 * f2 + c33 * f3) / det
    return torch.stack([xd, w1, w2, xdd, t1dd, t2dd], 1)


def rk4(s, u):
    dt = m.DT
    k1 = deriv(s, u); k2 = deriv(s + 0.5 * dt * k1, u)
    k3 = deriv(s + 0.5 * dt * k2, u); k4 = deriv(s + dt * k3, u)
    return s + dt / 6 * (k1 + 2 * k2 + 2 * k3 + k4)


def obs(s):
    x, t1, t2, xd, w1, w2 = s.unbind(1)
    return torch.stack([x / m.RAIL, xd / 3, torch.sin(t1), torch.cos(t1),
                        torch.sin(t2), torch.cos(t2), w1 / 10, w2 / 10], 1)


def lqr(s):
    e = torch.stack([s[:, 0], wrap(s[:, 1]), wrap(s[:, 2]), s[:, 3], s[:, 4], s[:, 5]], 1)
    return -(e @ K)


def lqr_v(s):
    e = torch.stack([s[:, 0], wrap(s[:, 1]), wrap(s[:, 2]), s[:, 3], s[:, 4], s[:, 5]], 1)
    return ((e @ P) * e).sum(1)


def rk4_dt(s, u, dt):
    k1 = deriv(s, u); k2 = deriv(s + 0.5 * dt * k1, u)
    k3 = deriv(s + 0.5 * dt * k2, u); k4 = deriv(s + dt * k3, u)
    return s + dt / 6 * (k1 + 2 * k2 + 2 * k3 + k4)


def recovers(s):
    ok = torch.ones(len(s), dtype=torch.bool)
    for _ in range(round(CHECK_S / CHECK_DT)):
        s = rk4_dt(s, lqr(s).clamp(-m.F_MAX, m.F_MAX), CHECK_DT)
        ok &= s[:, 0].abs() < m.RAIL - 0.05
    return ok & (lqr_v(s) < V_SETTLE)


def handoff(s, caught):
    near = lqr_v(s) < V_GATE
    out = torch.zeros(len(s), dtype=torch.bool)
    if near.any():
        idx = near.nonzero().squeeze(-1)
        out[idx] = recovers(s[idx])
    return out


def calibrate(n=20000, seconds=4.0, ok_rate=0.995):
    """Largest level c such that the saturated LQR, started anywhere on V = c, recovers
    (upright, cart never at a stop) at least ok_rate of the time."""
    Lc = torch.linalg.cholesky(P)                                 # P = L L^T
    z = torch.randn(n, 6); z = z / z.norm(dim=1, keepdim=True)
    dirs = torch.linalg.solve_triangular(Lc.T, z.T, upper=True).T  # e^T P e = 1
    def rate(c):
        s = dirs * math.sqrt(c)
        hit = torch.zeros(n, dtype=torch.bool)
        for _ in range(int(seconds * 240)):
            s = rk4(s, lqr(s).clamp(-m.F_MAX, m.F_MAX))
            hit |= s[:, 0].abs() > m.RAIL - 0.02
        ok = (wrap(s[:, 1]).abs() < 0.05) & (wrap(s[:, 2]).abs() < 0.05) & ~hit
        return ok.float().mean().item()
    lo, hi = 0.0, 1.0
    while rate(hi) >= ok_rate: lo, hi = hi, hi * 2
    for _ in range(8):
        mid = (lo + hi) / 2
        if rate(mid) >= ok_rate: lo = mid
        else: hi = mid
    return lo


def env_step(s, caught, a):
    """a in [-1,1] from the network; returns new state, caught flags, reward, and
    whether the cart touched an end stop. A touch ends the episode with a large
    penalty, so bouncing off the stop to swing up never pays."""
    u_nn = a.clamp(-1, 1) * m.F_MAX
    hit = torch.zeros(len(s), dtype=torch.bool)
    for _ in range(SUB):
        u = torch.where(caught, lqr(s), u_nn).clamp(-m.F_MAX, m.F_MAX)
        s = rk4(s, u)
        hit |= s[:, 0].abs() > m.RAIL - 0.02
    _tick[0] += 1
    if _tick[0] % CHECK_EVERY == 0:
        caught = handoff(s, caught)
    t1, t2 = s[:, 1], s[:, 2]
    height = (m.L1 * torch.cos(t1) + m.L2 * torch.cos(t2)) / (m.L1 + m.L2)   # -1..1
    near = ((s[:, 0].abs() - 1.1) / 0.5).clamp(min=0)          # 0 at 1.1 m, 1 at the stop
    # alive bonus + height in 0..2: a step is worth more than ending the episode,
    # so crashing into a stop to skip the hanging phase never pays
    calm = torch.exp(-lqr_v(s) / 60)    # grows as the state nears where the LQR can catch: arrive slow, not flung through
    r = 1.0 + (height + 1) + 3.0 * calm - 0.1 * (s[:, 0] / m.RAIL) ** 2 - 0.002 * (s[:, 4] ** 2 + s[:, 5] ** 2) \
        - 1.0 * near ** 2 - 30.0 * hit.float() - 0.02 * a ** 2 + 3.0 * caught.float()
    return s, caught, r, hit


def reset(n):
    s = torch.zeros(n, 6)
    hang = torch.rand(n) < 0.5
    # half start hanging (small noise), half anywhere with any spin
    s[:, 0] = torch.empty(n).uniform_(-1.0, 1.0)
    s[:, 1] = torch.where(hang, math.pi + 0.2 * torch.randn(n), torch.empty(n).uniform_(-math.pi, math.pi))
    s[:, 2] = torch.where(hang, math.pi + 0.2 * torch.randn(n), torch.empty(n).uniform_(-math.pi, math.pi))
    s[:, 3] = torch.where(hang, 0.2 * torch.randn(n), torch.empty(n).uniform_(-2, 2))
    s[:, 4] = torch.where(hang, 0.3 * torch.randn(n), torch.empty(n).uniform_(-6, 6))
    s[:, 5] = torch.where(hang, 0.3 * torch.randn(n), torch.empty(n).uniform_(-6, 6))
    return s


class Policy(nn.Module):
    def __init__(self):
        super().__init__()
        self.net = nn.Sequential(nn.Linear(8, H), nn.Tanh(), nn.Linear(H, H), nn.Tanh(), nn.Linear(H, 1))
        self.logstd = nn.Parameter(torch.tensor([-0.5]))

    def forward(self, o):
        return self.net(o).squeeze(-1)


value = nn.Sequential(nn.Linear(8, 128), nn.Tanh(), nn.Linear(128, 128), nn.Tanh(), nn.Linear(128, 1))


def save(pi, path="policy.json"):
    layers = [l for l in pi.net if isinstance(l, nn.Linear)]
    out = {"sub": SUB, "v_settle": V_SETTLE, "v_gate": V_GATE, "check_s": CHECK_S, "check_dt": CHECK_DT, "check_every": CHECK_EVERY,
           "P": [[round(float(x), 5) for x in row] for row in P],
           "obs_scale": {"x": m.RAIL, "xd": 3, "w": 10},
           "K": [round(float(k), 4) for k in K],
           "layers": [{"W": np.round(l.weight.detach().numpy(), 4).tolist(),
                       "b": np.round(l.bias.detach().numpy(), 4).tolist()} for l in layers]}
    json.dump(out, open(path, "w"), separators=(",", ":"))


def evaluate(pi, n=512, seconds=8):
    """Per start type (hanging, random): fraction that end caught, fraction that ever touched a stop."""
    res = []
    for hang in (True, False):
        s = reset(n)
        if hang:
            s[:, 1:3] = math.pi + 0.05 * torch.randn(n, 2); s[:, 3:] = 0
        c = torch.zeros(n, dtype=torch.bool); touched = torch.zeros(n, dtype=torch.bool)
        with torch.no_grad():
            for _ in range(int(seconds * 240 / SUB)):
                s, c, _, h = env_step(s, c, torch.tanh(pi(obs(s))))
                touched |= h
        res += [c.float().mean().item(), touched.float().mean().item()]
    return res


def main(iters):
    pi = Policy()
    try:
        if "--resume" in sys.argv: pi.load_state_dict(torch.load("policy.pt")); pi.logstd.data.fill_(math.log(0.3)); print("resumed")
    except Exception:
        pass
    opt = torch.optim.Adam(list(pi.parameters()) + list(value.parameters()), lr=3e-4)
    s, caught = reset(N_ENV), torch.zeros(N_ENV, dtype=torch.bool)
    t_ep = torch.randint(0, EP_LEN, (N_ENV,))
    gamma, lam = 0.99, 0.95
    t0 = time.time()
    for it in range(iters):
        O, A, LP, R, V, D = [], [], [], [], [], []
        with torch.no_grad():
            for _ in range(ROLL):
                o = obs(s); mu = pi(o); std = pi.logstd.exp()
                a = mu + std * torch.randn_like(mu)
                lp = -0.5 * ((a - mu) / std) ** 2 - pi.logstd
                v = value(o).squeeze(-1)
                s, caught, r, hit = env_step(s, caught, torch.tanh(a))
                t_ep += 1
                done = (t_ep >= EP_LEN) | hit
                O.append(o); A.append(a); LP.append(lp); R.append(r); V.append(v); D.append(done.float())
                if done.any():
                    idx = done.nonzero().squeeze(-1)
                    s[idx] = reset(len(idx)); caught[idx] = False; t_ep[idx] = 0
            v_last = value(obs(s)).squeeze(-1)
        adv = torch.zeros(ROLL, N_ENV); g = torch.zeros(N_ENV)
        for t in reversed(range(ROLL)):
            nv = v_last if t == ROLL - 1 else V[t + 1]
            delta = R[t] + gamma * nv * (1 - D[t]) - V[t]
            g = delta + gamma * lam * (1 - D[t]) * g
            adv[t] = g
        O = torch.cat(O); A = torch.cat(A); LP = torch.cat(LP); ADV = adv.reshape(-1)
        RET = ADV + torch.cat(V)
        ADV = (ADV - ADV.mean()) / (ADV.std() + 1e-8)
        n = len(O)
        for _ in range(4):
            perm = torch.randperm(n)
            with torch.no_grad(): pi.logstd.clamp_(min=math.log(0.15))  # keep exploring
            for k in range(0, n, 8192):
                b = perm[k:k + 8192]
                mu = pi(O[b]); std = pi.logstd.exp()
                lp = -0.5 * ((A[b] - mu) / std) ** 2 - pi.logstd
                ratio = (lp - LP[b]).exp()
                l_pi = -torch.min(ratio * ADV[b], ratio.clamp(0.8, 1.2) * ADV[b]).mean()
                l_v = ((value(O[b]).squeeze(-1) - RET[b]) ** 2).mean()
                opt.zero_grad(); (l_pi + 0.5 * l_v - 0.001 * pi.logstd.sum()).backward()
                nn.utils.clip_grad_norm_(list(pi.parameters()) + list(value.parameters()), 0.5)
                opt.step()
        if it % 25 == 0 or it == iters - 1:
            msg = f"it {it} r {torch.stack(R).mean():.3f} std {pi.logstd.exp().item():.2f} t {time.time()-t0:.0f}s"
            if it % 100 == 0 or it == iters - 1:
                hang, hang_w, rnd, rnd_w = evaluate(pi)
                msg += f"  caught: hanging {hang:.2f} random {rnd:.2f}  touched a stop: hanging {hang_w:.2f} random {rnd_w:.2f}"
                torch.save(pi.state_dict(), "policy.pt"); save(pi)
            print(msg, flush=True)


if __name__ == "__main__":
    V_SETTLE = calibrate()
    print(f"hand-off: predicted, settle below V {V_SETTLE:.4g}", flush=True)
    main(int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 1500)
