"""Gera os conceitos de logo do CareClock (símbolos e assinaturas) em SVG."""
import math
K='#1C1A17'
def pt(cx,cy,r,deg):
    a=math.radians(deg); return f"{cx+r*math.cos(a):.2f} {cy-r*math.sin(a):.2f}"
def seg(cx,cy,R,r,a0,a1,g):
    """Setor de anel de a0 a a1 (graus), com lados paralelos ao raio e folga g."""
    o=math.degrees(math.asin(g/2/R)); i=math.degrees(math.asin(g/2/r))
    return f"M{pt(cx,cy,R,a0+o)}A{R} {R} 0 0 0 {pt(cx,cy,R,a1-o)}L{pt(cx,cy,r,a1-i)}A{r} {r} 0 0 1 {pt(cx,cy,r,a0+i)}Z"
def svg(title,body,w=256): return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} 256" width="{w}" height="256" role="img"><title>{title}</title>{body}</svg>\n'

# A: anel dividido em quatro períodos; o da direita é a dose de agora. Cantos de raio 9.
def A(c=K,h=K):
    s="".join(seg(125,128,103,63,a,a+90,36) for a in (45,135,225))
    return f'<path fill="{c}" stroke="{c}" stroke-width="18" stroke-linejoin="round" d="{s}"/><circle cx="209" cy="128" r="36" fill="{h}"/>'
# B: bilhete preso por um ímã, que também é uma pessoa. Cantos de raio 8 nas quinas.
def B(c=K,h=K):
    body="M72 88H77.5A56 56 0 0 0 178.5 88H184A36 36 0 0 1 220 124V148H180A28 28 0 0 0 152 176V232H72A36 36 0 0 1 36 196V124A36 36 0 0 1 72 88Z"
    return (f'<circle cx="128" cy="56" r="40" fill="{c}"/><path d="{body}" fill="{c}" stroke="{c}" stroke-width="16" stroke-linejoin="round"/>'
            f'<path d="M190 182H217L186 213V186A4 4 0 0 1 190 182Z" fill="{h}" stroke="{h}" stroke-width="22" stroke-linejoin="round"/>')
# C: quadro de quatro períodos; um já foi marcado à mão
def C(c=K,h=K):
    t="".join(f'<rect x="{x}" y="{y}" width="100" height="100" rx="26" fill="{c}"/>' for x,y in ((14,34),(14,146),(126,146)))
    return t+f'<path d="M144 84L174 114L228 47" fill="none" stroke="{h}" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>'

# Assinatura desenhada: monolinha de 22, base 184, altura-x 88, caixa-alta 128
def word(c=K):
    sw,b,r=22,173,36; y=b-r; p=[]; x=0
    def capC(x):
        R=53; cy=b-R; cx=x+R
        return f"M{pt(cx,cy,R,42)}A{R} {R} 0 1 0 {pt(cx,cy,R,-42)}", cx+R*math.cos(math.radians(42))
    def cc(x): return f"M{pt(x+r,y,r,42)}A{r} {r} 0 1 0 {pt(x+r,y,r,-42)}", x+r+r*math.cos(math.radians(42))
    def a(x): return f"M{x+2*r} {y}A{r} {r} 0 1 0 {x} {y}A{r} {r} 0 1 0 {x+2*r} {y}M{x+2*r} {y-r}V{b}", x+2*r
    def rr(x): return f"M{x} {y-r}V{b}M{x} {y+2}A{r-4} {r-4} 0 0 1 {x+34} {y-r+1}", x+34
    def e(x): return f"M{x} {y}H{x+2*r}A{r} {r} 0 1 0 {pt(x+r,y,r,-42)}", x+2*r
    def l(x): return f"M{x} 64V{b}", x
    def o(x): return f"M{x+2*r} {y}A{r} {r} 0 1 0 {x} {y}A{r} {r} 0 1 0 {x+2*r} {y}Z", x+2*r
    def k(x): return f"M{x} 64V{b}M{x+50} {y-r}L{x} {y+12}M{x+21} {y-8}L{x+54} {b}", x+54
    for f,gap in ((capC,34),(a,40),(rr,26),(e,42),(capC,38),(l,38),(o,34),(cc,34),(k,0)):
        d,end=f(x); p.append(d); x=end+gap
    return f'<path d="{"".join(p)}" fill="none" stroke="{c}" stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round"/>', x
w,W=word()
for n,f in (('a',A),('b',B),('c',C)):
    open(f'{n}-simbolo.svg','w').write(svg('CareClock',f()))
    total=round(300+W+40)
    open(f'{n}-assinatura.svg','w').write(svg('CareClock',f'<g transform="translate(6 22) scale(.83)">{f()}</g><g transform="translate(280 4)">{w}</g>',total))
    G,Y,P='#1F5E4B','#FFE27A','#FAF7F2'
    open(f'{n}-cor.svg','w').write(svg('CareClock',f'<rect width="256" height="256" rx="57" fill="{G}"/><g transform="translate(44 44) scale(.656)">{f(P,Y)}</g>'))
