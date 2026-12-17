"""Baixa o modelo de voz (Whisper base, q8) para dentro do app no momento do build.
Assim o celular e o PC não precisam baixar 200 MB na primeira transcrição."""
import json, os, sys, urllib.request

MODELO = sys.argv[1] if len(sys.argv) > 1 else 'onnx-community/whisper-base'
DESTINO = os.path.join(sys.argv[2] if len(sys.argv) > 2 else 'app/src/main/assets/web/modelos', MODELO)
ONNX = {'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'}

def pegar(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'transcritor-build'})
    return urllib.request.urlopen(req, timeout=120)

lista = json.load(pegar(f'https://huggingface.co/api/models/{MODELO}/tree/main?recursive=1'))
alvos = [x for x in lista if x.get('type') == 'file' and (
    ('/' not in x['path'] and x['path'].endswith(('.json', '.txt'))) or x['path'] in ONNX)]
faltam = ONNX - {x['path'] for x in alvos}
if faltam:
    sys.exit(f'arquivos do modelo não encontrados: {faltam}')
total = 0
for x in alvos:
    caminho = os.path.join(DESTINO, x['path'])
    os.makedirs(os.path.dirname(caminho), exist_ok=True)
    with pegar(f'https://huggingface.co/{MODELO}/resolve/main/{x["path"]}') as r, open(caminho, 'wb') as f:
        while True:
            bloco = r.read(1 << 20)
            if not bloco:
                break
            f.write(bloco)
    tam = os.path.getsize(caminho)
    total += tam
    print(f'{x["path"]}: {tam / 1e6:.1f} MB')
print(f'total {total / 1e6:.1f} MB em {DESTINO}')
