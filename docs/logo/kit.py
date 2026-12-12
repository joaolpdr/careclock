"""Gera o kit da logo do CareClock (conceito B, o bilhete). Precisa de: pip install picosvg
Uso: python kit.py   →   escreve os SVG em kit/"""
import math, os
from picosvg.svg import SVG
TINTA,VERDE,PAPEL,AMARELO,AMBAR='#1C1A17','#1F5E4B','#FAF7F2','#FFE27A','#E8A317'
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'kit')
n=lambda v:f"{v:.2f}".rstrip('0').rstrip('.')

def simbolo(L,T,Rt,B,R,cy,rh,g,w,gap,f=8,ci=26,rho=11):
    """Só áreas preenchidas. L,T,Rt,B: caixa do bilhete; rh: ímã; g: folga do ímã; w: lado do canto cortado."""
    cx=(L+Rt)/2; N=rh+g; fy=T+f; dx=math.sqrt((N+f)**2-(fy-cy)**2)
    px,py=dx*N/(N+f),cy+(fy-cy)*N/(N+f); x,y=Rt-w,B-w; q=rho/math.sqrt(2)
    c=' '.join
    body=c(map(str,[f"M{n(L+R)} {n(T)}H{n(cx-dx)}",f"A{f} {f} 0 0 1 {n(cx-px)} {n(py)}",f"A{n(N)} {n(N)} 0 0 0 {n(cx+px)} {n(py)}",
      f"A{f} {f} 0 0 1 {n(cx+dx)} {n(T)}",f"H{n(Rt-R)}A{R} {R} 0 0 1 {n(Rt)} {n(T+R)}V{n(y-f)}A{f} {f} 0 0 1 {n(Rt-f)} {n(y)}",
      f"H{n(x+ci)}A{ci} {ci} 0 0 0 {n(x)} {n(y+ci)}V{n(B-f)}A{f} {f} 0 0 1 {n(x-f)} {n(B)}",
      f"H{n(L+R)}A{R} {R} 0 0 1 {n(L)} {n(B-R)}V{n(T+R)}A{R} {R} 0 0 1 {n(L+R)} {n(T)}Z"]))
    k=ci-gap if ci-gap>rho else rho           # canto interno concêntrico com o corte
    a,b=x+gap,y+gap; s=w-gap
    flap=(f"M{n(a+k)} {n(b)}H{n(Rt-rho)}A{rho} {rho} 0 0 1 {n(Rt-rho+q)} {n(b+rho+q)}L{n(a+rho+q)} {n(B-rho+q)}"
          f"A{rho} {rho} 0 0 1 {n(a)} {n(B-rho)}V{n(b+k)}A{k} {k} 0 0 1 {n(a+k)} {n(b)}Z")
    return lambda c,h: f'<circle cx="{n(cx)}" cy="{n(cy)}" r="{n(rh)}" fill="{c}"/><path fill="{c}" d="{body}"/><path fill="{h}" d="{flap}"/>'
normal =simbolo(28,80,228,240,44,56,40,16,80,18)
# Até 24 px: ímã maior, folgas de 24 e dobra maior, para cada parte ocupar pixels inteiros.
pequeno=simbolo(16,88,240,248,40,54,46,22,104,26,f=6,ci=30,rho=8)

def nome():
    """Monolinha de 22, base 173, topo das ascendentes 64, altura das minúsculas 94."""
    b,r=173,36; y=b-r; e=lambda X,Y,R,d:f"{X+R*math.cos(math.radians(d)):.2f} {Y-R*math.sin(math.radians(d)):.2f}"
    arco=lambda X,Y,R:f"M{e(X,Y,R,42)}A{R} {R} 0 1 0 {e(X,Y,R,-42)}"
    roda=lambda X:f"M{X+r} {y-r}A{r} {r} 0 1 0 {X+r} {y+r}A{r} {r} 0 1 0 {X+r} {y-r}Z"
    cos=math.cos(math.radians(42)); p=[]; x=0
    for L,folga in zip("CareClock",(34,40,28,40,38,37,34,38,0)):
        if L=='C': d,w=arco(x+53,b-53,53),53+53*cos
        if L=='c': d,w=arco(x+r,y,r),r+r*cos
        if L=='a': d,w=roda(x)+f"M{x+2*r} {y-r}V{b}",2*r
        if L=='o': d,w=roda(x),2*r
        if L=='l': d,w=f"M{x} 64V{b}",0
        if L=='r': d,w=f"M{x} {y-r}V{b}M{x} {y-4}C{x} {y-25} {x+14} {y-r} {x+32} {y-r}",32
        if L=='e': d,w=f"M{x} {y}H{x+2*r}A{r} {r} 0 1 0 {e(x+r,y,r,-42)}",2*r
        if L=='k': d,w=f"M{x} 64V{b}M{x+50} {y-r}L{x+5} {y+9}M{x+20} {y-6}L{x+54} {b}",54
        p.append(d); x+=w+folga
    return f'<path d="{"".join(p)}" fill="none" stroke="#000" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/>',x
_w,W=nome()
_p=SVG.fromstring(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-20 0 {W+40:.0f} 256">{_w}</svg>').topicosvg()
_f=[s.as_path().round_floats(2) for s in _p.shapes()]
LETRAS=' '.join(s.d for s in _f)
_b=[s.bounding_box() for s in _f]
BX=min(q.x for q in _b); EMX=max(q.x+q.w for q in _b)-BX

letras=lambda c:f'<path fill="{c}" d="{LETRAS}"/>'
def salvar(nome,corpo,w=256,h=256,titulo='CareClock'):
    w=round(w); h=round(h); p=os.path.join(OUT,nome); os.makedirs(os.path.dirname(p),exist_ok=True)
    open(p,'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {n(w)} {n(h)}" width="{n(w)}" height="{n(h)}" role="img"><title>{titulo}</title>{corpo}</svg>\n')
g=lambda x,y,s,b:f'<g transform="translate({n(x)} {n(y)}) scale({n(s)})">{b}</g>'
def horizontal(c,h,t): # símbolo de 176 de altura; base das letras alinhada à base do bilhete
    s=.8; return g(6,21.4,s,normal(c,h))+g(228-BX,29.4,1,letras(t)), 228+EMX+28
def empilhada(c,h,t):
    w=EMX+56; return g(w/2-128,8,1,normal(c,h))+g((w-EMX)/2-BX,225,1,letras(t)), w, 430
CORES={'cor':(VERDE,AMBAR,TINTA),'fundo-escuro':(PAPEL,AMARELO,PAPEL),'preto':('#000000',)*3,'branco':('#FFFFFF',)*3,'verde':(VERDE,)*3}
if __name__=='__main__':
    for nome,(c,h,t) in CORES.items():
        salvar(f'simbolo/simbolo-{nome}.svg',normal(c,h)); salvar(f'simbolo/simbolo-pequeno-{nome}.svg',pequeno(c,h))
        b,w=horizontal(c,h,t); salvar(f'assinatura/horizontal-{nome}.svg',b,w)
        b,w,a=empilhada(c,h,t); salvar(f'assinatura/empilhada-{nome}.svg',b,w,a)
        salvar(f'assinatura/nome-{nome}.svg',g(24-BX,0,1,letras(t)),EMX+48)
    # Ícones: s = lado do símbolo / lado da tela
    ic=lambda s,c,h,f=normal,fundo=None,r=0:(f'<rect width="256" height="256" rx="{r}" fill="{fundo}"/>' if fundo else '')+g(128-128*s,128-128*s,s,f(c,h))
    salvar('app/icon.svg',ic(.7,PAPEL,AMARELO,fundo=VERDE))
    salvar('app/icon-ios-escuro.svg',ic(.7,PAPEL,AMARELO))
    salvar('app/icon-ios-tingido.svg',ic(.7,'#FFFFFF','#B8B8B8',fundo='#000000'))
    salvar('app/android-icon-foreground.svg',ic(.52,PAPEL,AMARELO))
    salvar('app/android-icon-background.svg',f'<rect width="256" height="256" fill="{VERDE}"/>')
    salvar('app/android-icon-monochrome.svg',ic(.52,'#FFFFFF','#FFFFFF'))
    salvar('app/notification-icon.svg',ic(.92,'#FFFFFF','#FFFFFF',pequeno))
    salvar('app/splash-icon.svg',ic(.9,VERDE,AMBAR)); salvar('app/splash-icon-dark.svg',ic(.9,PAPEL,AMARELO))
    salvar('web/favicon.svg',ic(.8,PAPEL,AMARELO,pequeno,VERDE,56))
    salvar('web/apple-touch-icon.svg',ic(.7,PAPEL,AMARELO,fundo=VERDE))
