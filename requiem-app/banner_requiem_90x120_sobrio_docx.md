# UNIVERSIDADE DE FRANCA — UNIFRAN

**BACHARELADO EM CIÊNCIA DA COMPUTAÇÃO • TRABALHO DE CONCLUSÃO DE CURSO (2026)**

## REQUIEM: SISTEMA INTELIGENTE DE ACOMPANHAMENTO MUSICAL ADAPTATIVO EM TEMPO REAL BASEADO EM REDES NEURAIS LSTM E MODELOS OCULTOS DE MARKOV

**Autores:** Daniel Simões Fiacadori Borborema · Kaíque Freire dos Santos

**Orientador:** Prof. Dr. Fabiano Magrin da Costa Vieira

**Instituição:** Universidade de Franca — UNIFRAN, Franca, São Paulo, Brasil

**Dimensões de Impressão:** 90 cm (largura) × 120 cm (altura) — Proporção 3:4

### 1. INTRODUÇÃO

Na performance musical ao vivo, cantores e instrumentistas solistas (como violinistas e flautistas) frequentemente necessitam de um pianista acompanhador (correpetidor) capaz de responder às suas variações expressivas de andamento (*rubato*), pausas respiratórias e dinâmica. Contudo, faixas de áudio pré-gravadas (*backing tracks*) impõem um metrônomo mecânico inflexível, enquanto Estações de Trabalho (DAWs) tradicionais exigem atenção visual densa e manipulação manual incompatível com a execução em palco. Por outro lado, sistemas generativos puramente probabilísticos sofrem com alucinações harmônicas quando confrontados com o vibrato real de voz ou cordas. Nesse cenário, o projeto Requiem propõe um acompanhador musical inteligente executado 100% no cliente (*Client-Side AI*), combinando rastreamento estocástico de partitura (*Score Following*) e harmonização neural em tempo real com resposta visual bio-reativa de baixa distração.

### 2. OBJETIVOS

Projetar, implementar e validar a plataforma Requiem (Web e Desktop Tauri) como um pianista acompanhador virtual adaptativo em tempo real, operando em arquitetura dual (Modo Guiado por Partitura MIDI e Modo de Improviso Livre):

* Estimar frequência fundamental ($f_0$) em tempo real via algoritmo YIN com filtro de mediana de 7 quadros para suprimir vibrato ($\pm 30\text{–}60\text{ cents}$) e detectar *onsets*;

* Deconstruir arquivos MIDI via algoritmo *Sustained Skyline*, *template matching* métrico e extração da gramática harmônica Markoviana (*ScoreBuilder*);

* Rastrear a posição e o andamento do solista via Modelo Oculto de Markov (HMM Forward) com janela gaussiana e histerese de salto (*ScoreFollower*);

* Executar o *forward pass* da rede neural LSTM (treinada nos Corais de J. S. Bach) em TypeScript puro integrado à condução de vozes pianística (*VoiceLeading*) e API Spring Boot / PostgreSQL JSONB.

### 3. MÉTODOS — PIPELINE DE PROCESSAMENTO

| Estágio | Módulo | Especificação Técnica e Algoritmos | Latência | 
| ----- | ----- | ----- | ----- | 
| **01** | **Captura & DSP** | Microfone (Web Audio), Buffer 2048 amostras, YIN + Autocorrelação, Mediana 7 frames (anula vibrato $\pm 60\text{c}$) | **1,8 ms** | 
| **02** | **Análise Tonal / MIDI** | Krumhansl-Schmuckler (Pearson 24 perfis), ScoreBuilder (.mid): Sustained Skyline, N-Grams & Templates | **18,5 ms** | 
| **03** | **Score Follower** | HMM Online (Forward), Distribuição Log-Norm, Janela Gaussiana $\pm 1,5\text{c}$, Histerese (3 hits), Volante Adaptativo | **0,4 ms** | 
| **04** | **Motor LSTM (JSB)** | Treino: Corais de Bach, Embedding + LSTM(128→64), Chroma Melódico (12d), Forward Pass TS Puro, Scale Mask + Acústica | **14,2 ms** | 
| **05** | **Vozes & Síntese** | VoiceLeading (2 mãos), Baixo MIDI 36–47, Mão Dir. MIDI 52–76, Salamander Grand, Pedal Sincopado 0,45s | **0,1 ms** | 
| **06** | **Palco & Cloud API** | Loop Reativo 30 ms, DynamicRing Semafórico, Spring Boot 3 + JWT, PostgreSQL 16 JSONB, Loja de Presets (API) | **30,0 ms** | 

### 4. RESULTADOS E DISCUSSÃO

Os ensaios empíricos comprovaram a eficácia da arquitetura neuro-simbólica executada integralmente no cliente. Na matriz de transição harmônica, a fusão entre as probabilidades da LSTM (treinada nos corais de J. S. Bach) e a matriz empírica extraída de arquivos MIDI pelo *ScoreBuilder* (e persistida em JSONB via API Spring Boot 3 e Loja de Presets) priorizou cadências funcionais autênticas ($\text{V7}\rightarrow\text{I} = 0,68$; $\text{ii}\rightarrow\text{V7} = 0,64$) e eliminou choques dissonantes por mascaramento diatônico. No detector acústico, o filtro de mediana de 7 quadros sobre o estimador YIN neutralizou 100% das oscilações de vibrato de $\pm 56\text{ cents}$ e transientes de arco, mantendo a nota A4 estável. O rastreador HMM (*ScoreFollower*) manteve sincronismo contínuo com volante adaptativo e exigiu 3 confirmações consecutivas (histerese *Hold & Listen*) antes de saltar entre estrofes e refrões. Em desempenho, o ciclo reativo completo operou em 30,0 ms (inferência LSTM em 14,2 ms; HMM em 0,4 ms; *VoiceLeading* em 0,1 ms), abaixo do limiar psicoacústico de 35 ms, aliado à síntese do Salamander Grand Piano com pedal sincopado e anel semafórico *DynamicRing*.

| Métrica Avaliada | Parâmetro / Módulo | Resultado Empírico | 
| ----- | ----- | ----- | 
| **Cadências Funcionais (Markov/LSTM)** | Transições V7 → I e ii → V7 | $P(\text{I} \mid \text{V7}) = 0,68$ · $P(\text{V7} \mid \text{ii}) = 0,64$ · Mascaramento diatônico ativo | 
| **Estabilização de Pitch (usePitchDetector)** | YIN + Mediana 7 Frames sob Vibrato ±56c | 100% de supressão de trocas falsas (G#4/A#4); nota A4 (MIDI 69) estável | 
| **Desempenho Client-Side vs. Limiar** | Ciclo Reativo Total vs. Limiar Psicoacústico | 30,0 ms medidos (abaixo do limiar crítico de 35,0 ms) | 

### 5. CONCLUSÕES

O projeto Requiem demonstrou que é plenamente viável executar um acompanhador musical inteligente em tempo real diretamente no dispositivo do usuário sob o paradigma de *Client-Side AI*, garantindo latência imperceptível ($< 35\text{ ms}$), privacidade absoluta do sinal do microfone em conformidade com a LGPD e custo residual de infraestrutura. A integração entre estimação YIN com filtro de mediana, *Score Following* via HMM online com histerese de salto, inferência LSTM híbrida, condução de vozes pianística e síntese expressiva com pedal sincopado entrega uma ferramenta artística e pedagógica robusta, complementada pela API Spring Boot 3 com PostgreSQL JSONB para persistência e compartilhamento comunitário de configurações de acompanhamento.

### 6. REFERÊNCIAS

1. CUTHBERT, M. S.; ARRIETA, C. music21: A Toolkit for Computer-Aided Musicology and Symbolic Music Data. *ISMIR*, p. 637–642, 2010.

2. DANNENBERG, R. B. An On-Line Algorithm for Real-Time Accompaniment. *ICMC*, p. 193–198, 1984.

3. DE CHEVEIGNÉ, A.; KAWAHARA, H. YIN, a Fundamental Frequency Estimator for Speech and Music. *JASA*, v. 111, n. 4, p. 1917–1930, 2002.

4. HOCHREITER, S.; SCHMIDHUBER, J. Long Short-Term Memory. *Neural Computation*, v. 9, n. 8, p. 1735–1780, 1997.

5. KRUMHANSL, C. L. *Cognitive Foundations of Musical Pitch*. New York: Oxford University Press, 2001.

6. MANN, Y. Interactive Music on the Web with Tone.js. *Web Audio Conference (WAC)*, p. 1–6, 2015.

7. RABINER, L. R. A Tutorial on Hidden Markov Models. *Proceedings of the IEEE*, v. 77, n. 2, p. 257–286, 1989.