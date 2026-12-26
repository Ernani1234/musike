# Musike: Design System

## Design read

App de player de música pessoal para uso diário em celular e desktop, linguagem escura, simples e levemente gamer (atalhos de teclado, números em mono, indicadores vivos), apoiado em Tailwind v4 + Motion + Phosphor Icons.

Dials (`design-taste-frontend`): `DESIGN_VARIANCE 4` (app, previsível para o polegar) · `MOTION_INTENSITY 5` (feedback e transições de estado, nada decorativo) · `VISUAL_DENSITY 5` (listas de faixas precisam de densidade de app).

## Marca (estratégia `brandkit`)

- **Categoria:** player pessoal, cultural/gamer-adjacent.
- **Promessa:** sua música, sem interrupção.
- **Metáfora:** o equalizador. Três barras (alta, baixa, alta) formam um **M** com a silhueta de um medidor de áudio.
- **Sistema:** a marca e o indicador "tocando agora" são o mesmo objeto. O logo parado é a marca. As barras animadas na faixa ativa são a marca viva.
- **Tagline:** "Sem interrupção."

## Cor

Uma única cor de acento, **Volt**, sobre grafite frio. Distante do blurple do Discord, do verde do Spotify e do vermelho do YouTube.

| Token | Dark (padrão) | Light |
|---|---|---|
| `--bg` | `#0B0C0F` | `#F3F4F6` |
| `--surface-1` | `#121318` | `#FFFFFF` |
| `--surface-2` | `#181A20` | `#EEF0F3` |
| `--surface-3` | `#20232B` | `#E3E6EB` |
| `--line` | `rgb(255 255 255 / .07)` | `rgb(15 18 25 / .08)` |
| `--text` | `#ECEEF2` | `#12141A` |
| `--text-2` | `#9BA1AD` | `#555B67` |
| `--text-3` | `#6B717D` | `#7D8390` |
| `--accent` | `#C3EC52` (Volt) | `#C3EC52` |
| `--accent-ink` | `#0B0C0F` (texto sobre Volt) | `#0B0C0F` |
| `--accent-text` | `#C3EC52` | `#4A6300` (contraste AA em fundo claro) |

## Tipografia

- **Geist Variable:** UI e títulos (títulos com `tracking-tight`, peso 600-700).
- **Geist Mono Variable:** tempos, contadores, atalhos (`tabular-nums`). É o toque "gamer".
- Sem Inter, sem serif.

## Forma (regra única)

- Controles interativos (botões, chips, inputs, play): **pill / círculo**.
- Capas e tiles: **10 px** (lista) e **14 px** (cards e rail).
- Painéis e ilhas (player bar, painel lateral, sheet): **20 px**.

## Profundidade

- Superfícies se separam por tom (`surface-1/2/3`), não por sombra.
- Ilhas flutuantes (player bar, sheet) usam borda dupla: casca `surface-1` com hairline + núcleo `surface-2` com highlight interno `inset 0 1px 0 rgb(255 255 255 / .06)`.
- Sem glow neon. Estado ativo = anel interno Volt.
- `backdrop-blur` só em elementos fixos (player bar, tab bar, header).

## Movimento

- Princípio: a interface mostra sempre onde você está. Nada de cortes secos: o elemento tocado vira a página, voltar refaz o mesmo caminho e os menus nascem do botão que os abriu.
- Só `transform` e `opacity`, 180-280 ms, springs interrompíveis (`web/src/lib/motion.ts`); mudar de ideia no meio reage na hora.
- Elemento compartilhado (`layoutId`): a capa do álbum, do artista, da playlist e o nome do gênero crescem do tile/chip para o cabeçalho da página de detalhe, e voltam ao retornar. O mini player expande para a sheet Tocando agora com a mesma arte.
- Transições de página direcionais: avançar entra da direita com fade, voltar inverte; trocar de seção (rail no desktop, tab bar no celular) é crossfade com o indicador da seção ativa deslizando entre os itens. A profundidade das rotas fica em `web/src/lib/routes.ts`.
- Menus e diálogos crescem da origem (ponto ou botão que abriu) e fecham pelo caminho inverso. No desktop, popovers de hover usam intenção de cinco pontos: área segura do ponteiro aos quatro cantos do painel, redesenhada a cada movimento, e o elemento de baixo volta a responder após 50 ms de ponteiro parado.
- Listas animam layout ao adicionar, remover e reordenar; skeletons somem em fade para o conteúdo; toasts empilhados; play/pause em crossfade. Ações frequentes (seek, volume, digitar na busca) continuam instantâneas. Listas longas (mais de 48 faixas) usam linhas simples com `content-visibility`, sem animação de layout por linha, para a rolagem e as transições continuarem fluidas no celular.
- Curva padrão: `cubic-bezier(0.16, 1, 0.3, 1)`. Sheet Tocando agora: spring suave, arrastar para fechar; o botão voltar do Android fecha a sheet.
- Feedback de toque: `active:scale-[0.97]`.
- Equalizador animado só na faixa que está tocando.
- `prefers-reduced-motion`: respeitado via `MotionConfig`, tudo vira instantâneo, equalizador estático.

## Layout responsivo

| Faixa | Estrutura |
|---|---|
| < 768 px | Header compacto · conteúdo · mini player · tab bar inferior (safe-area) · Tocando agora em tela cheia |
| 768-1279 px | Rail de ícones (72 px) · conteúdo · player bar flutuante · fila como gaveta sobreposta |
| ≥ 1280 px | Rail expandido com rótulos (240 px) · conteúdo · painel direito fixo (Fila / Tocando agora + vídeo) · player bar |
