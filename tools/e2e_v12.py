# Sürüm 1.2 arayüz denemesi (yerel sunucu, telefon boyutu): sentetik metin yapıştırma ve telefonda okuma.
# Kullanım: python3 -m http.server 8765 -d docs &  ;  python3 tools/e2e_v12.py <DialysisAI_5000.csv>
import csv, sys
from playwright.sync_api import sync_playwright

CSV = sys.argv[1]
COLS = ['basvuru_sikayeti_tr', 'anamnez_tr', 'muayene_tr', 'laboratuvar_notu_tr', 'tedavi_oykusu_tr', 'veri_kalitesi_tr']
pick = {}
with open(CSV, encoding='utf-8') as f:
    for r in csv.DictReader(f):
        if r['scenario_id'] == '2' and float(r['BUN'] or 0) > 112:
            pick.setdefault('2', r)
        pick.setdefault(r['scenario_id'], r)
text = lambda sid: '\n'.join(pick[sid][c] for c in COLS)
logs = []


def paste(pg, t):
    pg.click('#newCase'); pg.click('button[data-act=new-yes]'); pg.wait_for_timeout(200)
    if not pg.eval_on_selector('#pasteBox', 'e=>e.open'):
        pg.click('#pasteBox summary')
    pg.fill('#paste', t)
    pg.click('#readText')
    pg.wait_for_function('!document.querySelector("#review").hidden')
    pg.check('#confirmBox'); pg.wait_for_timeout(250)


res = lambda pg: pg.inner_text('#resultBody .res').split('\n')[0] + ' | ' + pg.inner_text('#resultBody .res .u')
flags = lambda pg: pg.eval_on_selector_all('#resultBody .why > li .lvl', 'els=>els.map(e=>e.innerText)')
notes = lambda pg: pg.eval_on_selector_all('#resultBody .alert.info b', 'els=>els.map(e=>e.innerText)')
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True)
    pg = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    pg.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
    pg.on('pageerror', lambda e: logs.append(f'PAGEERROR: {e}'))
    pg.goto('http://localhost:8765/index.html'); pg.wait_for_timeout(800)
    print('sürüm:', pg.inner_text('#ver'))

    paste(pg, text('2'))
    pg.click('button[data-act=bulk]'); pg.click('button[data-act=bulk-yes]'); pg.wait_for_timeout(250)
    print('[2] BUN', pick['2']['BUN'], '→', res(pg))
    print('[2] bayraklar:', flags(pg))
    links = pg.eval_on_selector_all('#resultBody .why .src a', 'els=>els.map(e=>e.innerText)')
    print('[2] kaynak bağlantıları:', sorted(set(links)))
    pg.locator('#resultBody .why').scroll_into_view_if_needed()
    pg.screenshot(path='/tmp/v12-bun.png', full_page=False)

    for sid in ('5', '9'):
        paste(pg, text(sid))
        print(f'[{sid}]', pick[sid]['scenario'], '→', res(pg), '| notlar:', notes(pg))

    refs = pg.eval_on_selector_all('#resultBody details .refs li', 'els=>els.map(e=>e.innerText.slice(0,4))')
    print('kaynak listesi:', refs)

    # Telefonda okuma (sentetik kan gazı görüntüsü)
    pg.click('#newCase'); pg.click('button[data-act=new-yes]'); pg.wait_for_timeout(200)
    pg.set_input_files('#file', 'docs/ornekler/sentetik-kan-gazi.png')
    pg.wait_for_timeout(300)
    pg.click('#readDevice')
    pg.wait_for_function('!document.querySelector("#review").hidden', timeout=60000)
    labs = pg.eval_on_selector_all('#labs .lab', 'els=>els.map(e=>e.querySelector(".ln").innerText+" "+(e.querySelector("input")?.value||""))')
    print('telefonda okuma:', labs)
    b.close()
print('\n'.join(l for l in logs if 'PAGEERROR' in l or ('error' in l.lower() and '404' not in l))[:2000] or 'konsol hatası yok')
