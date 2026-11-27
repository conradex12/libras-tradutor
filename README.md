# Libras Tradutor

App web instalável (PWA) com dois modos separados, escolhidos na tela inicial:

- **Libras → Português**: a câmera reconhece o alfabeto manual e transforma em texto, com narração em voz.
- **Português → Libras**: abre o avatar 3D do **VLibras** (governo federal) para sinalizar o texto escrito.

As imagens da câmera são analisadas no navegador e não são enviadas a nenhum servidor.

## Como rodar

No Windows, dê dois cliques em `iniciar.bat` e abra http://localhost:8000 no Chrome ou Edge.
Ele inicia `server.py`, que serve o app e grava os dados de treino em `Banco_Libras/treinamento.db` (SQLite).
**Não use `python -m http.server`**: o servidor simples não grava no banco.

A câmera só funciona em `localhost` ou HTTPS. O servidor escuta apenas em `127.0.0.1`.

## Estrutura

| Arquivo | Função |
| --- | --- |
| `index.html` | As três telas: início, câmera e Português → Libras |
| `styles.css` | Visual (fontes locais em `fonts/`) |
| `app.js` | Navegação entre as telas (`#/camera`, `#/portugues`) |
| `camera.js` | Reconhecimento por câmera. Só é carregado e só liga a câmera ao abrir o modo |
| `vlibras.js` | Modo Português → Libras. O widget só é baixado ao abrir o modo e fica escondido nos outros |
| `sw.js`, `manifest.webmanifest` | Instalação como app e uso offline |
| `server.py`, `iniciar.bat`, `Banco_Libras/` | Servidor local e banco de dados |

## Modo Libras → Português

1. **MediaPipe Hand Landmarker** detecta 21 pontos da mão.
2. Os pontos são normalizados (posição, escala, mão esquerda espelhada).
3. Um classificador **k-NN** compara com os exemplos gravados na aba **Treinar**.
4. A letra entra no texto depois de cerca de 1 segundo estável. O anel em volta da letra mostra o progresso.
5. **Falar** lê o texto em português. Com a opção ligada, a palavra é narrada ao dar espaço.

Não há letras pré-treinadas: grave cerca de 40 exemplos de cada letra na aba **Treinar**. Para melhorar a precisão, grave com mais de uma pessoa, luz e ângulo.

### J e Z (movimento)

Em **Treinar → Movimentos: J e Z**, escolha a letra, grave e faça o sinal completo. Grave 8 a 12 exemplos ou mais de cada. O protótipo reamostra a sequência para 30 quadros e compara trajetórias com Dynamic Time Warping (DTW). O limiar é experimental. Valide com pessoas fluentes em Libras antes de apresentar métricas de precisão.

### Banco de dados local

Os exemplos estáticos e as sequências de J/Z ficam em `Banco_Libras/treinamento.db`, com uma cópia temporária no navegador. O servidor faz backup automático em `Banco_Libras/backups/` antes de cada gravação.

- **Treinar → Dados e backup**: exportar JSON, exportar CSV, importar JSON e apagar tudo.
- Para levar os dados a outro computador, feche o servidor e copie a pasta `Banco_Libras`.
- O servidor precisa ficar aberto enquanto o app é usado. Não mova o arquivo do banco com o servidor rodando.

## Modo Português → Libras (VLibras)

Escreva uma frase (ou use as frases prontas). O painel do avatar abre sozinho ao entrar no modo.
Conforme a [documentação oficial](https://vlibras.gov.br/doc/widget/installation/webpageintegration.html), com o painel aberto você **passa o mouse sobre o texto e clica nele** (no celular, toca) para o avatar sinalizar. O botão **Enviar ao avatar** repete esse gesto. O menu do painel também tem a função **Tradutor**, para digitar direto nele.

- Precisa de internet: o widget e o avatar vêm do serviço oficial do VLibras.
- O VLibras não oferece função para traduzir texto por código. A abertura automática do painel e o botão **Enviar ao avatar** simulam cliques e podem ser ignorados pelo widget. Nesse caso, use o ícone do VLibras e o clique no texto.
- A tradução automática pode errar e não substitui um intérprete humano.

## Publicar (web + app)

Suba a pasta em uma hospedagem estática com HTTPS (GitHub Pages, Netlify, Cloudflare Pages, Vercel). Sem o `server.py`, os dados de treino ficam só no navegador.

- **Android (Chrome)**: menu ⋮ → *Instalar app*.
- **iPhone (Safari)**: Compartilhar → *Adicionar à Tela de Início*.
- **Desktop (Chrome/Edge)**: ícone de instalar na barra de endereço.

Depois da primeira visita, o app e o modelo da mão ficam em cache. O reconhecimento funciona offline; o VLibras continua precisando de internet.

## Limitações conhecidas

- Reconhece letras do alfabeto manual, não palavras ou frases.
- Uma mão por vez. Iluminação ruim e fundo poluído reduzem a precisão.
- J e Z são experimentais.

## Próximos passos sugeridos

1. **Sinais de palavras**: gravar sequências e treinar um modelo (LSTM/Transformer pequeno, TensorFlow.js) no lugar do k-NN.
2. **Expressões faciais e corpo**: usar MediaPipe Holistic/Pose, que fazem parte da gramática da Libras.
3. **Avatar 3D próprio**: o modelo `modelos/Male_Adult_03.glb` e a visualização em Three.js citados em versões anteriores deste README não estão nesta versão do projeto.
4. **App de loja**: empacotar o PWA com Capacitor ou Trusted Web Activity.
5. **Dataset**: avaliar conjuntos públicos de Libras (ex.: MINDS-Libras) e validar com pessoas surdas e intérpretes.

## Fontes

Bricolage Grotesque e Atkinson Hyperlegible, ambas sob licença SIL Open Font License (cópias em `fonts/`).
