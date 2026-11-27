# Libras Tradutor

Aplicativo web instalável (PWA) com dois modos:
- **Libras → Português:** reconhece letras do alfabeto manual pela câmera e transforma em texto e voz.
- **Português → Libras:** utiliza o widget oficial VLibras.

## Acessar
Depois de ativar o GitHub Pages, o site ficará disponível em:
https://conradex12.github.io/libras-tradutor/

## Como usar
1. Abra o site em HTTPS e permita o acesso à câmera.
2. No modo **Libras → Português**, entre em **Treinar** e grave exemplos das letras antes de usar o reconhecimento.
3. No modo **Português → Libras**, escreva o texto e use o painel do VLibras.

## Armazenamento
Na versão hospedada pelo GitHub Pages, os exemplos de treinamento ficam no armazenamento local do navegador (localStorage), neste dispositivo e navegador. Eles não são sincronizados com outros dispositivos. A API Python/SQLite da versão local não está disponível no GitHub Pages.

## Requisitos e limitações
- O modo de câmera requer HTTPS ou localhost e permissão da câmera.
- O modo VLibras precisa de internet.
- O reconhecimento é de letras do alfabeto manual, não de palavras ou frases.
- Não há letras pré-treinadas: é necessário gravar exemplos na aba **Treinar**.
- J e Z usam reconhecimento experimental por movimento.
- A tradução automática não substitui um intérprete humano.

## Créditos
O projeto utiliza MediaPipe Tasks Vision e o widget oficial VLibras. As fontes locais estão acompanhadas de suas licenças na pasta `fonts/`.
