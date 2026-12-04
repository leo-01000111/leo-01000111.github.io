import numpy as np, model as m, lqr_study as L
from itertools import product
res=[]
for fmax,Qx,Qa,Qv,R in product([60,100],[5,30,100],[50,200],[1,10],[0.05,0.01]):
    K,_,_=m.lqr_gain(np.diag([Qx,Qa,Qa,Qv,Qv,Qv]),np.array([[R]]))
    res.append((L.maxkick(K,fmax,1.2),fmax,Qx,Qa,Qv,R))
for r in sorted(res,reverse=True)[:8]: print(r)
