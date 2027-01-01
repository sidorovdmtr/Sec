import os, shutil, json, subprocess
from pathlib import Path
H=os.path.dirname(os.path.abspath(__file__))+'/'
# Не заменяем готовую сборку при ошибках финансовых расчётов.
subprocess.run(['node', H+'test_core.js'], cwd=H, check=True)
core=open(H+'core.js',encoding='utf-8').read()
app=Path(H+'payments.js').read_text(encoding='utf-8')+'\n'+Path(H+'cost-plan.js').read_text(encoding='utf-8')+'\n'+Path(H+'channels.js').read_text(encoding='utf-8')+'\n'+Path(H+'management.js').read_text(encoding='utf-8')+'\n'+Path(H+'app.js').read_text(encoding='utf-8').replace('/* PAYMENTS */',Path(H+'payments-ui.js').read_text(encoding='utf-8')).replace('/* COST_PLAN */',Path(H+'cost-plan-ui.js').read_text(encoding='utf-8')).replace('/* MANAGEMENT_UI */',Path(H+'management-ui.js').read_text(encoding='utf-8')+'\n'+Path(H+'payroll.js').read_text(encoding='utf-8'))
css=open(H+'style.css',encoding='utf-8').read()
reports=Path(H+'reports.js').read_text(encoding='utf-8')
contacts=Path(H+'contacts.js').read_text(encoding='utf-8')
agent_tasks=Path(H+'../agent-tasks.js').read_text(encoding='utf-8')
XLSX='https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'
def page(config_tag, extra_head='', agent_script='<script src="agent-tasks.js"></script><script src="src/publications-cloud.js"></script><script src="src/contacts.js"></script><script src="src/reports.js"></script>'):
    return '''<!doctype html>
<html lang="ru" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Kubcrafter OS">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<title>Kubcrafter OS</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700&display=swap">
'''+extra_head+'''<style>
'''+css+'''
</style>
</head>
<body>
<div id="root"></div>
'''+config_tag+agent_script+'''
<script>
'''+core+'''
</script>
<script src="'''+XLSX+'''"></script>
<script>
'''+app+'''
</script>
</body>
</html>
'''
os.makedirs(H+'dist/deploy',exist_ok=True)
open(H+'dist/artifact.html','w',encoding='utf-8').write(page('<script>window.KC_CONFIG={allowProd:false,sw:false};</script>', agent_script='<script>'+agent_tasks+contacts+reports+'</script>'))
open(H+'dist/deploy/index.html','w',encoding='utf-8').write(page('<script src="config.js"></script>','<link rel="manifest" href="manifest.webmanifest">\n<link rel="icon" type="image/png" sizes="32x32" href="icon-32.png">\n<link rel="apple-touch-icon" href="icon-180.png">\n'))
print(len(page('')))

# в репозитории (рядом лежит firebase.json) готовый index.html копируется в корень, откуда его отдаёт GitHub Pages
root=os.path.dirname(os.path.dirname(H.rstrip('/')))
if os.path.exists(os.path.join(os.path.dirname(H.rstrip('/')),'firebase.json')):
    shutil.copy(H+'dist/deploy/index.html', os.path.join(os.path.dirname(H.rstrip('/')),'index.html'))
    print('index.html обновлён в корне репозитория')

# Keep the Content prototype self-contained under its offline Content Security Policy.
content = Path(H + '../content/index.html')
if content.exists():
    start, end = '<!-- agent-tasks:start -->', '<!-- agent-tasks:end -->'
    html = content.read_text(encoding='utf-8')
    if start in html and end in html:
        before, _, remaining = html.partition(start)
        _, _, after = remaining.partition(end)
        content.write_text(before + start + '\n<script>\n' + agent_tasks + '</script>\n' + end + after, encoding='utf-8')
