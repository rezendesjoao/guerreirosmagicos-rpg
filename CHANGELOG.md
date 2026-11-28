# Changelog

## 0.3.3

- Cartões do chat com a cara da ficha: faixa de céu no topo (violeta nas magias e manobras), página de cristal,
  dados como cristais lapidados (os que formam o crítico acendem), total grande, botões em pílula e borda que brilha
  em violeta no crítico, dourado no supremo e escura na falha crítica. As rolagens de dano e cura também.

## 0.3.2

- A **Falha Crítica** e o **Acerto Crítico Supremo** só acontecem quando **todos** os dados da rolagem caem em 1 (ou
  todos no maior número), em teste, arma ou magia: 1-1 / 6-6 numa arma de 2 dados, 1-1-1 / 6-6-6 em 3d6. Uma Clava
  (3d6, crítico com 2 iguais) que tira 1-5-1 agora é um Acerto Crítico normal, não Falha Crítica.

## 0.3.1

- Os testes (atributos, Corpo, Mente e a Disciplina da conjuração) rolam sempre **3d6 + o valor**; o crítico é o
  mesmo número nos três dados (1-1-1 Falha Crítica, 6-6-6 Acerto Crítico Supremo). A configuração de 2d6/3d6 saiu.
  As armas continuam com a própria linha de Crítico.

## 0.3.0

- **Atributos**: Percepção passou para os mentais (4 físicos e 4 mentais). Criação com 5 pontos físicos, 5 mentais e
  5 livres. **Defesa = 10 + Agilidade + Percepção**. Fichas antigas são convertidas sozinhas.
- **Frutos dos marcos** (compêndio Frutos): o Fruto do Vigor, o da Mente e o Prismático dão 1 ponto físico, mental ou
  livre. Arrastado para a ficha, o fruto é comido. Depois do primeiro fruto, os atributos podem passar de 7.
- **Três barras**: Barreira (cinza, máximo metade da Energia Vital), PEV (verde) e Mana (violeta). Campo de
  **deslocamento** (4; o tipo de herança pode mudar).
- **Mana**: começa em 0 em todo combate; +1 a cada teste em que passa (automático no ataque contra a Defesa do alvo
  e na conjuração); +1 para todos nas rodadas pares; a cada 5 de Mana, +1 em todas as rolagens; pode ficar negativa
  (e aí não dá para conjurar).
- **Conjuração**: teste de Disciplina contra a dificuldade da magia, com crítico; falhando, o **acidente mágico** da
  tabela (Dreno e Queima com botão para aplicar). Crítico dobra o dano da magia.
- **Magias**: 19 do Ranque E agrupadas por disciplina e Arcano (Energia: Ruína, Cura, Proteção; Criação: Céu, Água,
  Terra; Cósmica: Sol, Lua, Estrela; Proibida). Barreira virou **Barreira Mágica**; o campo Nível saiu.
- **Efeitos com acúmulo** (70): ícones no token pelo HUD e com contador na ficha. Os que mudam números já valem
  (Lentidão, Bravura, Guarda, Geladura, Fortificar, Frágil, Ofuscado, Acurácia, Selo…). A cada **manutenção** (nova
  rodada) Queimadura queima, Regeneração cura, Álgido dá Barreira, e cada efeito perde 1 acúmulo.
- **Aplicar dano, cura e barreira** pelos cartões nos tokens mirados ou selecionados (a Barreira absorve primeiro).
- **Manobras de Mana** (compêndio, 17): na aba Armas e Magias; clicar gasta a Mana.
- **Armas**: tipo, categoria (leve, média, pesada), propriedades, evolução e materiais; compêndio com Adaga, Espada
  Longa, Lança e Clava. "Força/2" arredonda para baixo.
- **Regras** novas: Combate e Ações, Manobras de Mana, Acidentes Mágicos e Arcanos, Armas, Efeitos e Acúmulos.

## 0.2.0

- **Heranças Sanguíneas** no compêndio: Morleniano, Dracun Squama, Folkas, Deva, Titã, Marebito, Eranko, Vathal e
  Ta-Ur, com os 29 tipos. Arrastar um tipo para a ficha traz a herança junto, soma os bônus nos atributos, na
  Energia Vital e na Mana Máxima e pergunta as escolhas (3 atributos diferentes do Plebeu e do Nobre, a casa do Nobre,
  o elemento da Armadura de Escamas).
- Compêndio de **Regras** (criação, testes e críticos, casas nobres, Morlai) e a **tabela de frequência** das
  heranças (d100, opcional).
- **Testes**: clicar num atributo, em Corpo ou em Mente rola os dados + o valor. Crítico quando todos os dados caem
  iguais (1-1-1 é Falha Crítica, 6-6-6 é Acerto Crítico Supremo); o cartão mostra a dificuldade alcançada e o botão
  "Passou (+1 Mana)". O número de dados (2d6 ou 3d6) é uma configuração do mundo.
- **Armas** com Acerto (ex.: 5d4 + Precisão), Crítico (quantos dados iguais), Dano, Alcance, Ranque, Peso e Valor; o
  dano do crítico sai dobrado. **Magias** pagas com Mana ou com Energia Vital pelo cartão.
- Energia Vital (25 + Resiliência × 3) e Mana Máxima (Sabedoria × 2) calculadas sozinhas; a Mana começa vazia.
  Vida e Energia Vital viraram uma barra só.
- Reação passou a se chamar **Agilidade**; Corpo, Mente e Defesa arredondam para baixo.
- Criação: no máximo 7 pontos por atributo (a herança pode passar disso) e aviso quando a distribuição não fecha
  10 físicos / 5 mentais / 5 livres.
- O Boletim virou **Maestria** (Escudos e Performática trocaram de lugar).
- Campos novos: Divindade, Tamanho, e Casa e Capital para o Nobre.

## 0.1.0

- Primeira versão: a ficha do Guerreiro Mágico em cinco abas (Ficha, Boletim, Armas e Magias, Inventário, História),
  nas cores da logo (céu, cristal, violeta e magenta).
- Atributos físicos e mágicos com Total Físico, Total Mágico, Total, Corpo, Mente e Defesa calculados.
- Boletim com as vinte disciplinas, notas de F a S e técnicas por disciplina.
- Armas, magias, objetos e técnicas como itens, editáveis direto na ficha; cartão de chat de cada item.
