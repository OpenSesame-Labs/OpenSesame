"""Reproduce with OPENBLAS_NUM_THREADS=1 python training/train.py (NumPy 2.3.5)."""
import base64
import json
import random
import re
from pathlib import Path
import numpy as np

rng = random.Random(412)
weights = np.random.default_rng(412)
labels = {
    'identifier': 'email|email address|account email|username|user|user name|login id|e-mail|your email|email or username',
    'current': 'current|current password|old|old password|existing password|your current password',
    'new': 'new|new password|choose password|choose a new password|set new password|create new password',
    'confirm': 'confirm|confirm password|confirm new password|retype new password|repeat password|repeat new password|password confirmation',
    'password': 'password|pass|your password|account password',
    'request': 'send reset link|send link|send recovery link|email reset link|request link|send password reset email|send reset email|request password reset|continue|next',
    'save': 'save|save changes|save password|save new password|update password|change|change password|reset password|set password|submit|set new password|confirm password|update my password',
    'login': 'sign in|sign-in|login|log in|sign me in',
    'other': 'help|cancel|delete account|discard changes|back|sign out|log out|security key|show password|forgot password|remove password|stop|close|save address|search|newsletter|one time code|verify code|unknown'
}
words = sorted(set(re.findall('[a-z]+', ' '.join(labels.values()))))
actions = ['identifier','current','new','password','request','save','login']
kinds = ['text','email','password','button','link']
goals = ['change','login','request']
tokens = words + ['#'+v for v in kinds] + ['@'+v for v in goals] + ['filled?', 'bias!']
width = 7
n = 24000
X = np.zeros((n,width,len(tokens)),dtype=np.float32)
Y = np.zeros(n,dtype=int)
# Demonstrations include shuffled layouts, incomplete forms, distractors,
# partial progress and dead ends. Target is one joint (pointer, action) or stop.
for i in range(n):
    goal = rng.choice(goals)
    steps = {'change':['current','new','confirm','save'], 'login':['identifier','password','login'], 'request':['identifier','request']}[goal]
    steps = [s for s in steps if s not in ['current','confirm'] and not (goal=='login' and s=='identifier') or rng.random()<.76]
    filled = set(steps[:rng.randrange(len(steps))])
    if rng.random()<.13:
        filled.update(steps[:-1])
        steps.pop()
    if rng.random()<.10:
        steps = []
    target = next((s for s in steps if s not in filled), None)
    page = steps + ['other']*rng.randrange(4)
    rng.shuffle(page)
    for j,s in enumerate(page):
        label = rng.choice(labels[s].split('|'))
        kind = rng.choice(['text','email']) if s=='identifier' else 'password' if s in ['new','confirm','current','password'] else rng.choice(kinds) if s=='other' else rng.choice(['link','button']) if s in ['login','request'] else 'button'
        feats = re.findall('[a-z]+',label)+['#'+kind,'@'+goal,'bias!']
        if s in filled:
            feats.append('filled?')
        X[i,j,[tokens.index(w) for w in feats]] = 1
        if s==target:
            Y[i] = 1+j*len(actions)+actions.index('new' if s=='confirm' else s)

# Shared encoder, sum pooling for page context, joint action scores.
h = 20
params = [weights.normal(0,.18,shape).astype('f') for shape in
          [(len(tokens),h),(2*h,h),(h,len(actions))]]
m = [np.zeros_like(p) for p in params]
v = [np.zeros_like(p) for p in params]
B = 128
for t in range(1,3502):
    idx = weights.integers(0,n-1000,B) if t<3501 else np.arange(n-1000,n)
    x,y = X[idx],Y[idx]
    A,D,F = params
    z = np.tanh(x@A)
    u = np.concatenate([z,np.broadcast_to(z.sum(1,keepdims=True),z.shape)],axis=2)
    r = np.tanh(u@D)
    scores = (r@F).reshape(len(idx),-1)
    scores[np.repeat(x[:,:,-1]==0,len(actions),axis=1)] = -100
    logits = np.pad(scores,((0,0),(1,0)))
    if t==3501:
        print('held-out accuracy',np.mean(logits.argmax(1)==y))
        break
    e = np.exp(logits-logits.max(1,keepdims=True))
    g = e/e.sum(1,keepdims=True)
    g[np.arange(B),y]-=1
    g = g[:,1:].reshape(B,width,-1)/B
    dr = (g@F.T)*(1-r*r)
    du = dr@D.T
    dz = (du[:,:,:h]+du[:,:,h:].sum(1,keepdims=True))*(1-z*z)
    grads = [(a.transpose(0,2,1)@b).sum(0) for a,b in [(x,dz),(u,dr),(r,g)]]
    for j,p in enumerate(params):
        m[j] = .9*m[j]+.1*grads[j]
        v[j] = .999*v[j]+.001*grads[j]**2
        p -= .008*m[j]/(np.sqrt(v[j])+1e-8)

scale = max(float(abs(p).max()) for p in params)/127
data = np.rint(np.concatenate([p.flatten() for p in params])/scale).astype('int8')
out = dict(tokens=tokens, hidden=h, scale=scale, data=base64.b64encode(data).decode())
Path(__file__).resolve().parents[1].joinpath('src/reset-policy.json').write_text(json.dumps(out,indent=2)+'\n')
