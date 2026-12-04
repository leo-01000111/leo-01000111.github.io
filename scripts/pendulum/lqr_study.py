import numpy as np, model as m
def kick_state(J):
    # horizontal impulse J [N s] on bob 2 from rest upright: dq = Minv * (Jac^T J)
    a=m.M1+m.M2
    Mm=np.array([[m.M+a,a*m.L1,m.M2*m.L2],[a*m.L1,a*m.L1**2,m.M2*m.L1*m.L2],[m.M2*m.L2,m.M2*m.L1*m.L2,m.M2*m.L2**2]])
    q=np.linalg.solve(Mm,np.array([J,J*m.L1,J*m.L2]))
    return np.array([0,0,0,*q])
def survives(K,fmax,J,release):
    s=kick_state(J); on=True
    for _ in range(240*5):
        if on and (abs(m.wrap(s[1]))>release or abs(m.wrap(s[2]))>release): on=False
        u=np.clip(-K@np.array([s[0],m.wrap(s[1]),m.wrap(s[2]),*s[3:]]),-fmax,fmax) if on else 0
        old=m.F_MAX; m.F_MAX=fmax; s=m.step(s,u); m.F_MAX=old
    return on and abs(m.wrap(s[1]))<0.05 and abs(m.wrap(s[2]))<0.05
def maxkick(K,fmax,release):
    best=0
    for J in np.arange(0.05,3.0,0.05):
        if survives(K,fmax,J,release): best=J
        else: break
    return best
for fmax in [40,80,150]:
    for Qa,R in [(50,0.05),(200,0.01),(500,0.002)]:
        K,_,_=m.lqr_gain(np.diag([5,Qa,Qa,1,1,1]),np.array([[R]]))
        print(f"F {fmax:4} Qa {Qa:4} R {R:<6} release 0.6: {maxkick(K,fmax,0.6):.2f} N s   release 1.2: {maxkick(K,fmax,1.2):.2f} N s")
