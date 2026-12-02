/**
 * The spells of ranks D, C and B (and Desvelar, of rank E), from the user's Roll20 handouts ("Magias V."), written into
 * src/data/magias.json (the rank E spells already there are kept, with their level and rolls filled in).
 *
 *   node tools/magias-novas.mjs
 *
 * Every spell here is automated by module/spells.mjs (by its name); the rolls and effect lines below are what the item
 * sheet shows and what the generic buttons apply when a spell has no automation.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = path.join(ROOT, "src", "data", "magias.json");

/** "Dano = 2d6+Força" → { rotulo, formula, unidade }. */
const rol = list => list.map(s => {
  const [rotulo, formula] = s.split("=").map(x => x.trim());
  const unit = formula.match(/^(.*?)\s+(litros|horas|metros|espaços|quilos|rodadas)$/);
  return { rotulo, formula: unit ? unit[1] : formula, unidade: unit ? unit[2] : "" };
});
/** "queimadura 3 corpo", "esmero 3 si" → effect lines. */
const ef = list => list.map(s => {
  const [id, n, ...rest] = s.split(" ");
  return { id, n: Number(n) || 1, resist: rest.find(r => r === "corpo" || r === "mente") ?? "", dc: "", self: rest.includes("si") };
});

const spells = [];
/** A spell: rank, arcano, name and the rest. */
function S(ranque, arcano, name, o) {
  spells.push({
    name, frase: o.f ?? "", custo: o.c ?? 0, alcance: String(o.al ?? ""), conjuracao: o.cj ?? "Normal", reacao: !!o.rx,
    dificuldade: o.d ?? 0, nivel: o.n ?? "", ranque, arcano, elemento: o.el ?? "magico", efeito: o.sum ?? "",
    rolagens: rol(o.rol ?? []), efeitos: ef(o.ef ?? []), descricao: o.desc.trim().replace(/\n\s+/g, "\n")
  });
}

// ===================================================================================================== Ranque E
S("E", "estrela", "Desvelar", {
  f: "Estrela que sonda, véu que se desfaz, na teia do éter, a magia se refaz.", c: 1, al: 10, cj: "Rápida", d: 13, n: "Aprendiz",
  sum: "Revela magias a 10 (1 de Mana por rodada)",
  desc: `O conjurador concentra sua visão, permitindo que a energia do Arcano da Estrela flua através de seus olhos. Ele passa a perceber fluxos de energia mágica, auras de encantamentos e a presença de magias ativas ou residuais em até 10 espaços.
  Além da mera detecção, o Desvelar permite ao conjurador interpretar a "qualidade" da magia: ele pode discernir se é uma magia de cura, de dano, de ilusão ou de manipulação. A magia também indica o nível aproximado de poder da magia detectada (novato, aprendiz, experiente) e se ela possui uma natureza corruptora ou benéfica. É uma ferramenta poderosa para entender as manipulações mágicas ao seu redor.
  - Custo: 1 por rodada (pago a cada manutenção enquanto mantida).`
});

// ===================================================================================================== Ranque D
// ---- Sol
S("D", "sol", "Luz Resplandecente", {
  f: "Que a luz solar se faça presente...", c: 5, al: 0, d: 12, n: "Aprendiz", sum: "2d6+For ao redor; Explosão Rápida 1d6+For",
  rol: ["Dano = 2d6+Força", "Dano da Explosão Rápida = 1d6+Força"],
  desc: `Empregada por Palamedes Leporis da Casa Dheguinsa, o Santo da Lança.
  Concentrando o poder da luz, cria uma cadeia de explosões luminosas ao seu redor que causa dano a alvos no alcance e a alvos adjacentes aos mesmos.
  - Quando usada sobre um Morto-Vivo de Ranque abaixo de Elite, o empurra 3 espaços para trás e aplica Derrubado caso falhe em um teste de Mente.
  - É possível usar uma ação rápida e 6 de recursos para usar esta magia novamente (Explosão Rápida).`
});
S("D", "sol", "Fogo Caçador", {
  c: 3, al: 4, d: 14, n: "Aprendiz", el: "calor", sum: "1d8+Pot; 2d8+Pot×2 e 5 Queimadura em peludos",
  rol: ["Dano = 1d8+Pot", "Dano a Pelagem, Lã ou Plumagem = 2d8+Pot*2"], ef: ["queimadura 5"],
  desc: `O conjurador dispara uma chama alaranjada encantada, alimentada com Mana e criada para aderir rapidamente a fibras naturais. Alimentadas pela Mana, as labaredas consomem pelos, lã e plumagens com muito mais intensidade do que carne ou couro, tornando-se a arma favorita de caçadores de grandes feras.
  - Se o alvo possuir Pelagem, Lã ou Plumagem (Heranças com pelo, Erankos, Talvar e Ta-Urs), o ataque causa dano maior e aplica 5xQueimadura sem necessidade de testes.
  Notas do GM: projeta um cone 1-3-5 de calor à sua frente; o calor é insuficiente para causar qualquer tipo de dano, mas pode fazer com que objetos ou alvos propícios comecem a entrar em combustão, como grama seca ou pavios.`
});
S("D", "sol", "Animus Clemente", {
  f: "Vontade sagrada do céu, sal da terra, manifeste-se!", c: 3, al: 4, cj: "Rápida", d: 12, n: "Aprendiz", sum: "3 Ardor na arma", ef: ["ardor 3"],
  desc: `Este feitiço envolve uma arma com fogo azul sagrado e purificador, tornando-a maior e mais eficaz. Quando o feitiço é lançado, um fio de fogo dourado se estende de suas mãos para envolver a arma. Torna a arma do alvo coberta por 3xArdor.`
});
S("D", "sol", "Liturgia da Primeira Luz", {
  f: "Ó aurora, visita este corpo antes que a dor desperte.", c: 3, al: 4, cj: "Rápida", d: 10, n: "Novato", sum: "3 Esmero", ef: ["esmero 3"],
  desc: `Um feixe de luz dos primeiros raios de sol incide sobre o personagem, potencializando as curas recebidas e ministradas enquanto estiver iluminado, ou seja, recebe 3xEsmero.`
});
// ---- Céu
S("D", "ceu", "Gume de Borus", {
  f: "Lauda violenta, tornai a lâmina que dilacera todas as incertezas...", c: 4, al: 4, d: 11, n: "Novato", sum: "1d6+Pot ×2 (×4 em Voadores); 3 Desorientar",
  rol: ["Dano por Gume = 1d6+Pot"], ef: ["desorientar 3 mente"],
  desc: `Criada pelo cavaleiro Borus.
  Movimenta sua arma ou braço duas vezes como se fosse uma espada, transformando os cortes no ar em duas lâminas voadoras que percorrem o ar acertando o primeiro alvo em seu caminho, causando dano duas vezes e aplicando 3xDesorientar caso o alvo falhe em um teste de Mente.
  - Essa magia atinge inimigos voadores; contra Voadores o dano acontece 4 vezes.`
});
S("D", "ceu", "Infusão Primavera", {
  f: "Doce dama das flores, marque o meu alvo com seu doce afago...", c: 2, al: 4, cj: "Rápida", d: 12, n: "Aprendiz", sum: "Primavera a cada dano (até 5); ativar: Pot por acúmulo",
  rol: ["Dano por Primavera = Pot*1", "Dano do Inverno = 2d6"],
  desc: `O conjurador cria uma nuvem de pétalas de flor que circunda o alvo constantemente. Cada vez que o alvo recebe dano, ele recebe 1 acúmulo de Primavera, até 5. Gastando uma ação normal o conjurador pode ativar os acúmulos de Primavera, fazendo com que as pétalas girem rapidamente retalhando o inimigo, causando Pot×1 para cada acúmulo de Primavera em uma área de 2x2 ao redor do alvo primário.
  - Caso o alvo esteja com acúmulos de Geladura, quando ativada esta magia se transforma em Infusão Inverno, tornando os acúmulos de Primavera em acúmulos de Geladura e causando 2d6 adicionais.`
});
S("D", "ceu", "Sopro Gelado", {
  f: "Esfrie...", c: 1, al: "Cone 1-3", cj: "Rápida", d: 9, n: "Novato", el: "frio", sum: "Cone 1-3: 2d6+Res; 1 Geladura (+2 se já tiver)",
  rol: ["Dano do Sopro = 2d6+Res"], ef: ["geladura 1 mente"],
  desc: `Exala um sopro de gelo primordial que congela a umidade do ar em um instante, transformando-a em uma neblina gélida ou em cristais cortantes, em uma área 1-3 vinda de sua boca.
  - Aplica 1xGeladura caso o alvo falhe em um teste de Mente.
  - Caso o alvo já esteja com acúmulos de Geladura, adiciona +2 a estes.`
});
S("D", "ceu", "Pequeno Mensageiro", {
  f: "Emissário e confidente, revele-se!", c: 2, al: 0, d: 10, n: "Novato", sum: "Mensagem de até 30 palavras",
  desc: `Em troca de um pequeno doce, grão, semente ou outro alimento adequado, você invoca um diminuto roedor ou pássaro encantado, que assume temporariamente a função de seu mensageiro.
  - O emissário é incapaz de lutar, causar dano ou utilizar habilidades ofensivas.
  - Ele pode memorizar e reproduzir uma mensagem de até 3 frases ou 30 palavras, levando-a a qualquer criatura que o conjurador conheça ou consiga descrever com clareza suficiente.
  - O emissário desloca-se 20 espaços por rodada, ignorando terrenos difíceis comuns, procurando o destinatário da maneira mais segura possível.
  - Após entregar a mensagem, a criatura perde a magia e retorna à sua vida normal.
  - O emissário evita perigos sempre que possível, mas pode ser capturado ou morto normalmente.
  - Caso não consiga localizar o destinatário em até 24 horas, retorna ao conjurador (se ainda estiver vivo).
  - A mensagem é reproduzida exatamente como foi memorizada, inclusive o tom de voz e as emoções empregadas durante a gravação.
  - Se o destinatário desejar responder imediatamente, o mesmo animal pode memorizar uma nova mensagem de até 15 palavras e retornar ao conjurador antes que a magia se dissipe.`
});
// ---- Terra
S("D", "terra", "Fusão Gnômica", {
  f: "Oh encontro magnético dos espíritos da terra...", c: 4, al: 4, d: 13, n: "Aprendiz", sum: "2d6+Pot/2 ×2; empurra 1, Derrubado; Estalagmite",
  rol: ["Dano das Estalagmites = 2d6+Pot/2", "Durabilidade da Estalagmite = 10+Sab*2"], ef: ["derrubado 1 corpo"],
  desc: `Magia favorita de Hyu Ying. Efeito de Terreno.
  Invocando os espíritos da terra de duas direções diferentes, cria uma profusão rochosa que se une, salta do chão e acerta um alvo, causando dano duas vezes, empurrando o alvo 1 espaço aleatoriamente e o afligindo com Derrubado caso falhe em um teste de Corpo. Após brotar do chão a estaca de pedra permanece ali, impedindo que aquele espaço seja atravessado ou ocupado.
  - Durabilidade da Estalagmite formada = 10 + (Sabedoria × 2).`
});
S("D", "terra", "Harmonia com a Natureza", {
  f: "Grande carvalho, me agracie com a visão de suas vastas raízes!", c: 4, al: 0, cj: "Total", d: 13, n: "Aprendiz", sum: "Um dos cinco dons da natureza",
  desc: `Você se conecta com o ambiente ao seu redor, se tornando mais sintonizado com ele, e escolhe um dos efeitos abaixo:
  - Seu grupo não pode ficar perdido neste local a não ser por meios mágicos.
  - Mesmo quando engajado em outras atividades enquanto viaja (como vasculhando, navegando ou rastreando), você se mantém alerta a perigos.
  - Se estiver viajando sozinho, você se move furtivamente em sua velocidade normal.
  - Quando vasculhar, você achará o dobro de alimentos e mantimentos que acharia.
  - Enquanto rastreia outras criaturas, você também descobre seu número, tamanho e há quanto tempo passaram ali.`
});
S("D", "terra", "Floraturgia", {
  f: "Dai-me o dom da compreensão de toda a flora", c: 1, al: 0, cj: "Rápida", d: 9, n: "Novato", sum: "Conversar com plantas",
  desc: `Permite conversar com flores de qualquer espécie. Com isso é possível instruir uma planta para que cresça mais rápido, gere frutos ou desabroche.
  - A complexidade da conversa depende do nível de inteligência do ser, ou do número de pétalas de suas flores, o que for maior.
  - Você pode acelerar o florescimento de uma planta ou amadurecer um fruto que esteja próximo da colheita.
  - Uma vez por conjuração, uma flor pode compartilhar uma lembrança de algo que tenha ocorrido em seu campo de visão nas últimas 24 horas, descrevendo os acontecimentos conforme sua limitada percepção da natureza.`
});
S("D", "terra", "Dedos de Héracles", {
  f: "Soterre o meu alvo com epitáfios de poder.", c: 3, al: 4, d: 11, n: "Novato", sum: "3 × 1d6+Pot/3; dobro em barreiras",
  rol: ["Dano por Pedregulho = 1d6+Pot/3"],
  desc: `Fechando seu punho, é capaz de concentrar areia e poeira contida no ar para formar três pedregulhos de rocha sólida ao redor do alvo, que após um breve instante é golpeado pelos três objetos voadores quase ao mesmo tempo, causando dano elevado a barreiras e escudos.
  - O dano é duplicado quando acerta barreiras e escudos mágicos.`
});
// ---- Água
S("D", "agua", "Míssil Aquático", {
  f: "Gotas cristalinas, formem um torpedo para rasgar o céu.", c: 4, al: 5, d: 12, n: "Aprendiz", sum: "2d6+Pot×2 (3d6 na chuva); Molhado",
  rol: ["Dano do Míssil = 2d6+Pot*2", "Dano sob água ou chuva = 3d6+Pot*2"], ef: ["molhado 1"],
  desc: `Conjura uma forma serpentina de água que avança 5 espaços para frente, atingindo o primeiro alvo no caminho e causando dano. Esta magia tem seu poder aumentado e seu deslocamento reiniciado quando passa por uma superfície de água, podendo deslocar mais 5 espaços a partir dela. Torna o alvo Molhado se acertar.
  - Se conjurada sobre superfície de água ou sob chuva, o dano é 3d6+Pot×2.`
});
S("D", "agua", "Faxina das Ondinas", {
  f: "Como asseadas empregadas...", c: 1, al: 1, cj: "Rápida", d: 9, n: "Novato", sum: "Remove Queimadura, Geladura, Sonolento e Fedorento",
  rol: ["Bolhas = Pot*3"],
  desc: `Cria bolhas transparentes e translúcidas em quantidade igual à sua Potência × 3; você pode regular o número de bolhas até seu máximo como preferir. Estas bolhas explodem ao toque e em grande quantidade criam uma sensação de limpeza e bem-estar; podem remover sujeira de objetos ou roupas, servindo também para lavar o rosto de manhã.
  - Esta magia retira os efeitos de Queimadura, Geladura, Sonolento e Fedorento.`
});
S("D", "agua", "Beijo da Sereia", {
  f: "Donzela dos mares, conceda sua carícia...", c: 3, al: 1, cj: "Rápida", d: 13, n: "Aprendiz", sum: "1 Guarda e respiração aquática", ef: ["guarda 1"],
  desc: `Ao se aproximar de um alvo, o conjurador entoa palavras mágicas e em seguida aproxima seus lábios, tocando-os suavemente. O alvo beijado não sente nada diferente (talvez uma leve excitação), mas começa a desfrutar de respiração aquática e sente que suas capacidades de previsão e pontaria foram aumentadas, recebendo 1xGuarda.`
});
S("D", "agua", "Voz do Mar", {
  f: "Murmúrio oceânico, que a cantiga abissal acalme e entorpeça!", c: 4, al: 4, d: 14, n: "Aprendiz", sum: "2 Sonolento; ecoa em área 2 no seu turno", ef: ["sonolento 2 mente"],
  desc: `Invoca o poder sereno e, ao mesmo tempo, avassalador das profundezas oceânicas. Ao proferir o encantamento, o conjurador tece uma melodia etérea e hipnótica, uma ressonância das marés e dos sussurros das correntes submarinas. Essa canção mística, quase um lamento distante, envolve o alvo com uma calma irrefreável, preenchendo sua mente com paz e letargia e aplicando 2xSono caso falhe em um teste de Mente.
  - Caso você termine sua ação executando essa magia, no começo de seu próximo turno os alvos em uma área de 2 ao redor do alvo devem fazer outro teste ou receberão 2xSono também.`
});
// ---- Lua
S("D", "lua", "Ilusão", {
  f: "A realidade some, outra visão consome.", c: 5, al: 4, d: 14, n: "Aprendiz", sum: "Ilusão por Pot rodadas",
  rol: ["Duração = Pot*1 rodadas", "Tamanho máximo = Pot*3 metros"],
  desc: `Cria uma ilusão visual nascida de reflexos turvos, com efeitos sonoros, olfativos e térmicos. Contudo ela não possui solidez e não pode ferir ninguém. A ilusão dura uma quantidade de rodadas igual à sua Potência.
  - O tamanho máximo da ilusão é igual à sua Potência × 3 em metros quadrados.
  - Esta magia pode ser usada para fazer você ter outra aparência à sua escolha seguindo as regras desta magia; atributos e equipamento não são alterados.
  - Para perceber que é uma ilusão é necessário um teste de Percepção de quem a estiver vendo ou ouvindo. Tocar a ilusão projetada permite que o alvo faça um teste de Mente para perceber que é uma ilusão.
  - Caso conjurada à noite, a dificuldade para detectar a ilusão aumenta em 5.`
});
S("D", "lua", "Lacre Espiritual", {
  f: "Sobre o corpo, gravo o selo. Sobre a mana, decreto o silêncio!", c: 2, al: 4, cj: "Rápida", d: 12, n: "Aprendiz", sum: "3 Selo", ef: ["selo 3 mente"],
  desc: `Traça um selo espiritual sobre o alvo; correntes espirituais surgem e prendem o espírito, embaralhando o fluxo de sua Mana e desarmonizando seu yin e yang. Enquanto o selo persistir, sua energia mágica torna-se incapaz de responder à sua vontade. Aplica 3xSelo se o alvo falhar no teste de Mente.`
});
S("D", "lua", "Exorcismo Tao", {
  f: "Seja sentenciado pelo poder sagrado da luz!", c: 3, al: 4, d: 13, n: "Aprendiz", sum: "3d4+Sab×2 a Mortos-Vivos, Demônios e Marebitos",
  rol: ["Dano dos Selos = 3d4+Sab*2"],
  desc: `Selos de papel se formam ao redor do alvo; as inscrições então se iluminam com escritos sânscritos que explodem causando dano. Causa alto dano caso o alvo seja um Morto-Vivo, Demônio ou Marebito. Se o alvo não se enquadrar em nenhuma dessas condições, a magia não causa dano.`
});
S("D", "lua", "Surto Mental", {
  f: "O saber ancestral aos vermes subvertem!", c: 5, al: 4, cj: "Rápida", d: 13, n: "Aprendiz", sum: "3 Genialidade; +1 Mana abaixo de 50%", ef: ["genialidade 3"],
  desc: `Estimula a mente de um alvo, elevando seu coeficiente intelectual exponencialmente. Confere o efeito de 3xGenialidade ao alvo.
  - Caso o alvo esteja com menos de 50% da Energia Vital, recebe 1 de Mana.`
});
// ---- Estrela
S("D", "estrela", "Estrelas Cadentes", {
  f: "Incontáveis viajantes do espaço, venham!!", c: 3, al: 4, d: 12, n: "Aprendiz", sum: "3 × 1d6, nunca erra; desabilita Construtos",
  rol: ["Dano por Estrela = 1d6"],
  desc: `Invoca estrelas cadentes que voam aleatoriamente antes de acertarem o mesmo alvo. As estrelas nunca erram seu alvo; essa magia acerta três vezes.
  - Quando usada sobre um Construto de Ranque abaixo de Elite, o desabilita por 1 rodada.`
});
S("D", "estrela", "Antares", {
  f: "Estrela rubra brilhante no céu, guie esta lâmina...", c: 1, al: 4, cj: "Rápida", d: 12, n: "Aprendiz", sum: "3 Acurácia", ef: ["acuracia 3"],
  desc: `O conjurador encanta sua arma ou a de um aliado com um brilho escarlate estelar, concedendo 3xAcurácia.`
});
S("D", "estrela", "Petardo de Fada", {
  f: "Oh badalada das flores, exploda!!", c: 2, al: 4, d: 11, n: "Novato", sum: "2d4+Pot×2; tira 1 efeito benéfico (todos em Dracun)",
  rol: ["Dano do Petardo = 2d4+Pot*2", "Dano a Dracun = 4d4+Pot*2"],
  desc: `Concentra energia feérica em um espaço, fazendo-o explodir em pétalas, ar comprimido e algumas joaninhas, removendo 1 Efeito Benéfico de um alvo.
  - Causa mais dano a Répteis e Herdeiros Dracun Squama e remove todos os seus efeitos benéficos.`
});
S("D", "estrela", "Troca", {
  f: "...", c: 5, al: 6, cj: "Rápida", d: 13, n: "Aprendiz", sum: "Troca de lugar com um alvo",
  desc: `Troca de lugar com um alvo dentro do alcance.
  - Pode trocar de lugar com aliados ou inimigos.`
});
// ---- Proibida
S("D", "proibida", "Força Umbra", {
  f: "Um grito banhado em sangue, o rasgará em pedaços...", c: 6, al: 4, d: 13, n: "Experiente", sum: "2d12+Pot×2; abatido vira Esfera de Sangue",
  rol: ["Dano da Garra = 2d12+Pot*2", "Cura do Orbe de Sangue = 1d4+Sab/3"],
  desc: `Uma garra de trevas surge e agarra o alvo, cravando suas grandes unhas em sua carne e causando dano. Caso o alvo seja eliminado, uma esfera de sangue ocupará o espaço que aquele alvo ocupava; caso o conjurador ataque a esfera, uma torrente de sangue voa em direção a ele restaurando uma quantidade de Energia Vital.
  - Caso a esfera de sangue seja atacada por outra pessoa que não seja o conjurador, ela explode, aplicando o valor de sangue armazenado como dano defensável em uma área 2x2 ao seu redor, dividido entre os alvos.`
});
S("D", "proibida", "Lamento de Asta", {
  f: "Das profundezas onde nem a luz ousa existir, destilo o fel da criação esquecida.", c: 5, al: 5, d: 13, n: "Aprendiz", sum: "Área 2x2: 2d8+Pot×2, 2 Quebrado; poça de ácido",
  rol: ["Dano do Ácido = 2d8+Pot*2", "Dano a Morlenianos = 3d8+Pot*2", "Dano da Poça = Pot"], ef: ["quebrado 2 mente"],
  desc: `Uma gota de ácido proibido é condensada a partir da Mana corrompida do conjurador. Ao atingir o alvo, ela explode em uma chuva viscosa de líquido negro-esverdeado em uma área 2x2, criando uma poça de ácido que continua consumindo tudo o que toca, recusando-se a desaparecer, causando dano e 2xQuebrado caso o alvo falhe em um teste de Mente.
  - Morlenianos sofrem 3d8+Pot×2.`
});
S("D", "proibida", "Beijo Ardente do Mal", {
  f: "O abraço do fogo é coberto de afagos...", c: 5, al: 1, d: 13, n: "Aprendiz", el: "calor", sum: "1d6+Pot e 3 Maldição; em aliado, 3 Ardor",
  rol: ["Dano do Beijo = 1d6+Pot"], ef: ["maldicao 3 mente"],
  desc: `O conjurador infunde uma parte de seu corpo (geralmente uma mão ou os lábios) com uma energia sombria e flamejante. Ao tocar o alvo, essa energia é transferida, queimando sua vitalidade e, em casos mais graves, seu próprio espírito, deixando uma marca visível e dolorosa de escuridão e chamas, aplicando dano e 3xMaldição caso o alvo falhe em um teste de Mente.
  - Se usada sobre um aliado, aplica 3xArdor sobre a arma dele (um fogo azul impuro e profano envolve a arma, tornando-a maior e mais eficaz).`
});
// ---- Cura
S("D", "cura", "Sarar Feridas", {
  f: "Luz da cura, envolva este corpo com seus braços!", c: 3, al: 4, d: 13, n: "Aprendiz", sum: "Cura 3d4+Sab×2 (não em si)",
  rol: ["Cura = 3d4+Sab*2"],
  desc: `Energia positiva é canalizada pelas mãos e visa fechar feridas com maior eficácia. Não pode ser usada em si mesmo.`
});
S("D", "cura", "Graça Divina", {
  f: "Que o último suspiro não seja o fim, mas o início de uma nova esperança.", c: 5, al: 4, d: 16, n: "Experiente", sum: "3 Graça", ef: ["graca 3"],
  desc: `O conjurador invoca uma bênção sagrada que repousa sobre a alma do alvo, adiando seu destino até que toda a graça concedida seja consumida. Concede 3xGraça ao alvo.
  - Todos os acúmulos de Graça são consumidos ao reviver o alvo.`
});
S("D", "cura", "Patientia", {
  f: "Aquieta-te, coração!", c: 3, al: 4, cj: "Rápida", d: 10, n: "Novato", sum: "Pacifica; remove Covardia, Tolice, Desorientar, Medo, Fúria",
  ef: ["pacificado 1 mente"],
  desc: `Esta magia acalma as criaturas na área para que não possam atacar ou realizar qualquer tipo de ação agressiva (mas podem se defender normalmente) caso falhem em um teste de Mente. Qualquer ameaça óbvia anula a magia.
  - Remove efeitos como Covardia, Tolice, Desorientar, Medo e Fúria.
  - Se o alvo for da herança Dracun Squama, recebe 2xSelo se falhar em um teste de Mente.`
});
S("D", "cura", "Doce Mel", {
  f: "Flor que cura, mel que renova, vida que aflora!", c: 4, al: 4, d: 12, n: "Aprendiz", sum: "2 Regeneração (cura o que já tinha)", ef: ["regeneracao 2"],
  desc: `Você conjura uma fina camada de mel dourado e cintilante sobre um alvo que possa tocar ou ver dentro do alcance. Este mel, imbuído de essência vital floral, possui propriedades restauradoras surpreendentes. Enquanto coberto pelo mel o alvo ganha 2 acúmulos de Regeneração.
  - Se esta magia for aplicada em um alvo que já possua Regeneração ativa, o alvo recupera instantaneamente pontos de vida iguais ao valor total de Regeneração que já possuía.`
});
// ---- Proteção
S("D", "protecao", "Barreira Fortificada", {
  f: "Luz geométrica, torne-se o meu escudo!", c: 5, al: 0, cj: "Rápida", rx: true, d: 14, n: "Aprendiz", sum: "Barreira 3d4+Sab×2",
  rol: ["Durabilidade da Barreira = 3d4+Sab*2"],
  desc: `Ergue uma parede protetora transparente fortificada que resiste a danos. Pode ser usada como Reação a um ataque.
  - Barreiras podem se somar até o valor máximo igual à metade dos PEVs máximos do alvo.`
});
S("D", "protecao", "Runa Chave", {
  f: "Abra-te Sésamo! Fecha-te Mésamo!", c: 1, al: 1, cj: "Rápida", d: 10, n: "Novato", sum: "50% de abrir qualquer tranca",
  desc: `Desenha uma runa sobre um objeto; após a ativação, uma chave mágica é criada e funciona como uma chave improvisada que possui 50% de chance de funcionar e abrir qualquer porta ou objeto trancado. Caso funcione, um barulho alto de tranca ressoa pelo cômodo.
  - O efeito de tranca pode ser removido usando magias que anulam efeitos, como Desencantar.`
});
S("D", "protecao", "Escudo Besouro", {
  f: "Asas fibrosas, tornem-se escudo ferrenho.", c: 3, al: 0, cj: "Rápida", rx: true, d: 13, n: "Aprendiz", sum: "Barreira 2d4+Pot×2; quebrada, +1 Mana",
  rol: ["Barreira = 2d4+Pot*2"],
  desc: `Um gigantesco, cintilante e translúcido besouro plana à sua frente, oferecendo uma cobertura semelhante a uma barreira mágica que lhe protege de investidas inimigas. Pode ser usada como Reação.
  - Caso este escudo seja quebrado (recebendo mais dano do que suporta), você ganha 1 de Mana.`
});
S("D", "protecao", "Soldados Ancestrais", {
  f: "Guerreiros antigos, marchem ao meu comando...", c: 5, al: 1, cj: "Conjunta", d: 14, n: "Aprendiz", sum: "Soldados de terracota por 3 rodadas",
  rol: ["Dano da Maça dos Soldados = 1d6+Pot", "Durabilidade do Soldado = 5+Pot"],
  desc: `O conjurador cria, juntando fragmentos de terra ao seu redor, soldados de argila e barro prontos para receber seu comando, surgindo em espaços adjacentes disponíveis. O soldado agirá após seu mestre, atacando com suas maças de terracota os alvos que seu mestre julgar, como os que se aproximem do conjurador.
  - Um soldado adicional pode ser convocado para cada Estalagmite invocada pelo conjurador ainda presente em campo.
  - Soldados podem também desempenhar tarefas simples, como carregar objetos ou proteger um lugar ou área específica.
  - Criações feitas por esta magia duram 3 rodadas, até terem seus pontos de durabilidade zerados, ou se distanciarem mais de 20 espaços de seu mago.`
});
// ---- Ruína
S("D", "ruina", "Lança Arcana", {
  f: "Pela magia que desfaz a vida, pela flecha que jamais perde o caminho, eu selo tua recuperação.", c: 4, al: 4, d: 15, n: "Aprendiz", sum: "5d4+Pot×2 (+1 por efeito); 2 Anti-Cura",
  rol: ["Dano = 5d4+Pot*2"], ef: ["anticura 2 corpo"],
  desc: `Dispara uma flecha de energia arcana capaz de perseguir alvos, aplicando 2xAnti-Cura caso o alvo falhe em um teste de Corpo.
  - Esse dardo regenera PEVs de inimigos do tipo Morto-Vivo.
  - Causa +1 de dano extra por efeito diferente que o alvo possua no momento.
  Notas do GM: dispara de suas mãos ou arma uma única seta de pura energia negativa que voa acertando o primeiro alvo no caminho.`
});
S("D", "ruina", "Fogo Fantasma", {
  f: "Cativem, chamas do submundo!", c: 3, al: 4, d: 12, n: "Novato", sum: "Drena 1d4+Sab de Mana",
  rol: ["Dano à Mana = 1d4+Sab"],
  desc: `Fascina um inimigo usando uma chama fantasma dançante. A chama é bela e alterna entre várias cores de forma sobrenatural e cativante. Caso o alvo falhe em um teste de Mente, tem sua Mana drenada.
  - Caso o alvo esteja sofrendo de Queimadura ou Desorientar, recebe o dano do efeito em sua Mana também.`
});
S("D", "ruina", "Sibilo Ignóbil", {
  f: "Que o engano floresça, que a dúvida se instale", c: 4, al: 4, d: 15, n: "Aprendiz", sum: "3 Azarado", ef: ["azarado 3"],
  desc: `O conjurador estende a mão como se fosse tocar o alvo, e seus dedos parecem cintilar com uma energia sutil e tentadora. Ele sussurra com uma voz suave e persuasiva, e uma faísca dourada quase imperceptível parece transferir-se do toque do conjurador para o alvo, aplicando 3xAzarado.`
});

// ===================================================================================================== Ranque C
// ---- Sol
S("C", "sol", "Plumas de Fênix", {
  f: "Trino flamejante, avante!", c: 3, al: 4, d: 12, n: "Novato", el: "calor", sum: "3 × 1d6+Pot/2; repete a Queimadura",
  rol: ["Dano por Esfera = 1d6+Pot/2"],
  desc: `Projeta calor à sua frente; o calor é insuficiente para causar qualquer tipo de dano, mas pode fazer com que objetos ou alvos propícios comecem a entrar em combustão, como grama seca ou pavios. O conjurador envia então 3 esferas flamejantes ao alvo no alcance, causando dano 1 vez por esfera.
  - Caso o alvo já sofra de Queimadura, ele recebe o dano da Queimadura novamente.`
});
S("C", "sol", "Incêndio", {
  f: "Sofra, rodeado de fagulhas vorazes que tudo consomem...", c: 3, al: 4, cj: "Rápida", d: 10, n: "Novato", el: "calor", sum: "Parede de fogo de 3: 3 Queimadura",
  ef: ["queimadura 3 corpo"],
  desc: `Magia favorita de Pepper Paprika Peppermint.
  Ateia uma parede de chamas a alvos no alcance 4, atingindo os alvos à direita e à esquerda do principal e criando uma cerca viva de fogo que ateia em chamas aqueles que passarem por ela. Aplica 3xQueimadura nos alvos caso falhem em um teste de Corpo contra o seu teste de Disciplina da magia.`
});
S("C", "sol", "Bendição", {
  f: "Graça da luz, habite nesta morada...", c: 2, al: 4, d: 12, n: "Aprendiz", sum: "3 Benção na arma", ef: ["bencao 3"],
  desc: `Concede Benção. Encanta a arma de um aliado com luz solar bendita, concedendo 3xBenção.
  - Caso alveje inimigos do tipo Morto-Vivo, o dano da arma abençoada aumenta em +3.
  - A Maldição remove este efeito.`
});
S("C", "sol", "Tocha Guia", {
  f: "Brilho do sol, mostre o caminho...", c: 1, al: 1, cj: "Rápida", d: 9, n: "Novato", sum: "Luz de 3 espaços (+3 por Mana)",
  rol: ["Alcance da Luz = 3+3 espaços"],
  desc: `Luz Reveladora. Conjura uma pequena esfera de luminescência bem clara e alaranjada que viaja ao lado do conjurador iluminando os arredores. Em calabouços, essa luz sempre brilha mais forte quanto mais próximo estiver da saída, produzindo um singelo som quando se está bem próximo.
  - O alcance da luz pode ser aumentado gastando Mana: 3 espaços + 3 por Mana usada na conjuração.
  - Fornece uma baixa fonte de calor.`
});
// ---- Céu
S("C", "ceu", "Raio da Fenda", {
  f: "Flecha de luz, perfure meu alvo.", c: 3, al: 4, d: 13, n: "Aprendiz", el: "eletrico", sum: "2d8+Pot×2; Choque; salta para quem tem Choque",
  rol: ["Dano do Raio = 2d8+Pot*2"], ef: ["choque 1 corpo"],
  desc: `Produz uma centelha elétrica em suas mãos e atira um raio relampejante que voa em linha reta, acertando em cheio o primeiro alvo em seu caminho.
  - Aplica Choque no alvo caso falhe em um teste de Corpo.
  - O dano desta magia salta para inimigos que possuam a marca de Choque em até 4 espaços.`
});
S("C", "ceu", "Frente Fria", {
  f: "Espírito gelado, seu toque gela a alma.", c: 3, al: 4, d: 12, n: "Aprendiz", el: "frio", sum: "2d6+Pot×2; 2d6+Pot em linha de 3",
  rol: ["Dano ao primeiro alvo = 2d6+Pot*2", "Dano aos alvos secundários = 2d6+Pot"],
  desc: `Conjura uma nuvem de ar gelado que percorre uma área causando dano, maior no primeiro alvo acertado no percurso do ar gélido.
  - O conjurador escolhe o eixo X (direita e esquerda) ou Y (cima e baixo) para afetar alvos a até 3 espaços nestas direções do alvo principal, que sofrem o mesmo efeito com direito a se defenderem normalmente.
  - Alvos com acúmulos de Geladura recebem +2 de dano.`
});
S("C", "ceu", "Compasso do Falcão", {
  f: "Que o mundo acompanhe o primeiro bater de asas...", c: 2, al: 4, cj: "Rápida", d: 11, n: "Novato", sum: "3 Celeridade", ef: ["celeridade 3"],
  desc: `Uma pulsação ágil ecoa pelo ar, semelhante ao instante em que um falcão mergulha sobre sua presa. O ritmo do alvo se adianta ao restante do mundo, seus reflexos se aguçam e seus movimentos parecem surgir um momento antes do esperado. Cada gesto encontra o tempo exato para acontecer, como se o próprio destino abrisse caminho à sua frente. Concede 3 acúmulos de Celeridade.`
});
S("C", "ceu", "Compasso do Dodô", {
  f: "Que o tempo pese sobre as asas que já não voam...", c: 2, al: 4, cj: "Rápida", d: 11, n: "Novato", sum: "3 Lentidão", ef: ["lentidao 3"],
  desc: `Uma cadência pesada envolve o alvo como areia acumulando-se em uma ampulheta esquecida. Seus movimentos tornam-se tardios, suas decisões chegam um instante tarde demais e o mundo parece avançar enquanto ele luta para acompanhá-lo. Cada ação exige esforço, como se o próprio tempo se recusasse a seguir seu ritmo. Aplica 3 acúmulos de Lentidão.`
});
// ---- Terra
S("C", "terra", "Alabarda Arenosa", {
  f: "Reúnam-se, infinitos fragmentos deixados pelo tempo...", c: 3, al: 4, d: 11, n: "Aprendiz", sum: "1d4+Pot penetrante; vidro em área se Queimadura",
  rol: ["Dano da Alabarda = 1d4+Pot", "Dano dos Estilhaços de Vidro = 1d4+Pot"],
  desc: `Cria uma lança de areia condensada que avança até o inimigo e causa dano leve penetrante, acertando o primeiro alvo no caminho.
  - Caso o alvo sofra de Queimadura, a areia derrete e solidifica rapidamente em vidro, aplicando o dano penetrante dos estilhaços em uma área 2x2 ao redor do alvo primário.`
});
S("C", "terra", "Gavinhas", {
  f: "Expandam-se, braços da terra", c: 2, al: 4, cj: "Rápida", d: 11, n: "Novato", sum: "Enraizado; fogo queima as gavinhas (2d6)",
  rol: ["Comprimento da Corda = Sab*2 metros", "Durabilidade das Gavinhas = 10+Sab", "Dano das Chamas = 2d6"], ef: ["enraizado 2 corpo"],
  desc: `Efeito de Terreno. Invoca uma planta cujas trepadeiras surgem para laçar o alvo, mirando em suas pernas e o enraizando caso falhe em um teste de Corpo, tornando-se Enraizado. Estas gavinhas podem ser usadas da mesma maneira que uma corda de cânhamo.
  - Caso o alvo sob o efeito desta magia seja acertado por alguma magia que lide com fogo, ou pelo efeito Queimadura, chamas são ateadas às trepadeiras, ferindo as gavinhas e o alvo em 2d6.`
});
S("C", "terra", "Proteção da Sorte Travessa", {
  f: "Que a sorte me ache, que a falha se vá, a pele de bode ninguém irá furar!", c: 5, al: 0, d: 13, n: "Aprendiz", sum: "2 Trevo", ef: ["trevo 2 si"],
  desc: `Invoca uma aura de proteção inconstante, abençoada pela sorte e pela tenacidade caprina. Uma breve e quase imperceptível aura esverdeada, como a folha de um trevo, irradia do alvo, enquanto sua pele parece momentaneamente mais rígida. Concede 2xTrevo.`
});
S("C", "terra", "Coração de Grifo", {
  f: "Ferro e poder, imbuam estes braços...", c: 2, al: 4, cj: "Rápida", d: 11, n: "Novato", sum: "3 Bravura ou 3 Pujança",
  desc: `Uma poderosa luz quente e inspiradora da terra imbui o alvo com visão aguçada e coragem inabalável, aumentando suas capacidades físicas. Concede 3 acúmulos de Bravura ou 3 acúmulos de Pujança.`
});
S("C", "terra", "Coração de Podorna", {
  f: "Incerteza e tibieza, drenem a coragem.", c: 2, al: 4, cj: "Rápida", d: 11, n: "Novato", sum: "3 Covardia", ef: ["covardia 3"],
  desc: `Uma poderosa luz nefasta e abafadora causa incertezas e hesitação no coração do alvo. Aplica 3 acúmulos de Covardia.`
});
// ---- Água
S("C", "agua", "Garoa Quente", {
  f: "Tchau preguiça, tchau sujeira, adeus cheirinho de suor!", c: 2, al: 0, d: 11, n: "Novato", sum: "Chuva quente 2x2: remove Fedorento",
  desc: `Efeito de Clima. Produz uma pequena e confortável chuva de água quente em uma área 2x2 ao redor do conjurador, ótima para tomar banho e curar resfriados, mas que não serve para beber. A magia perdura enquanto as palavras forem entoadas ritmicamente.
  - As gotas quentes removem o efeito de Fedorento e proporcionam grande frescor.`
});
S("C", "agua", "Garra do Inverno", {
  f: "Besta cruel que vaga as montanhas, sua presa jaz à minha frente.", c: 2, al: 4, cj: "Rápida", d: 11, n: "Aprendiz", sum: "2 Geladura", ef: ["geladura 2 corpo"],
  desc: `Congela o sangue de um alvo criando uma ulceração gelada, resfriando músculos e tecidos. Inflige 2 acúmulos de Geladura caso o alvo falhe em um teste de Corpo.`
});
S("C", "agua", "Bolha Mágica", {
  c: 3, al: 4, cj: "Rápida", d: 12, n: "Aprendiz", sum: "3 Bolha Mágica", ef: ["bolhamagica 3 mente"],
  desc: `Envolve o alvo em uma bolha mágica. Magias de dano, cura ou barreira conjuradas sobre o afetado têm seus efeitos reduzidos em 2 por acúmulo.
  - O handout só traz a linha do efeito: custo, alcance, conjuração e dificuldade são provisórios (ajuste na ficha do item).`
});
S("C", "agua", "Canção da Maré", {
  f: "Que o mar se erga sem hesitação...", c: 2, al: 4, cj: "Rápida", d: 11, n: "Novato", sum: "3 Fortificar", ef: ["fortificar 3"],
  desc: `Uma melodia suave como a maré subindo em praias esquecidas, harmonizando o fluxo vital do alvo com o ritmo do oceano. A energia se estabiliza e se expande, fortalecendo corpo e estrutura como se fossem sustentados por águas profundas e serenas. Concede 3 acúmulos de Fortificar.`
});
S("C", "agua", "Canção do Abismo", {
  f: "Do fundo, escuto teu colapso cantar...", c: 2, al: 4, cj: "Rápida", d: 11, n: "Novato", sum: "3 Frágil", ef: ["fragil 3 mente"],
  desc: `Uma melodia distorcida que não é ouvida com os ouvidos, mas sentida nas estruturas internas do corpo e da mente. A pressão abissal ecoa em cada fibra do alvo, desfazendo sua estabilidade como correntezas que puxam tudo para o fundo sem retorno. Aplica 3 acúmulos de Frágil caso o alvo falhe em um teste de Mente.`
});
// ---- Lua
S("C", "lua", "Eclipse de Moroi", {
  f: "Vós sereis castigado pelo esplendor da luz!", c: 4, al: 4, d: 12, n: "Aprendiz", sum: "Glifo explode na manutenção: 2d10+Pot×2",
  rol: ["Dano do Glifo = 2d10+Pot*2"],
  desc: `Um glifo mágico é desenhado no chão formando uma lua cheia; poucos segundos depois o glifo explode, aplicando dano ao alvo durante a manutenção. Caso o alvo conjure uma magia, a explosão acontece prematuramente.
  - Quando usada sobre uma Besta de Ranque abaixo de Elite, a coloca sob o efeito de Fúria.`
});
S("C", "lua", "Eco Silencioso", {
  f: "Que o olhar engane, pois o eco do meu eu agora se expande.", c: 3, al: 4, d: 14, n: "Aprendiz", sum: "Cópia ilusória com 1 PEV",
  desc: `Cria uma cópia ilusória do conjurador (o Companheiro Lunar) em um espaço desocupado dentro do alcance. Ela possui 1 PEV e pode se deslocar e realizar ações simples sob comando do conjurador.
  - Pode falar, imitar os movimentos do conjurador, carregar objetos leves e interagir com elementos do cenário que não exijam força significativa.
  - O Companheiro Lunar desaparece imediatamente ao perder seu único PEV.
  - Especial: não pode causar dano real. Pode, entretanto, enganar criaturas, atrair ataques, acionar armadilhas, bloquear a visão e provocar reações de inimigos.`
});
S("C", "lua", "Seu Medo", {
  f: "Materializa-te, terror do coração!!", c: 5, al: 6, cj: "Rápida", d: 13, n: "Experiente", sum: "Medo por 3 turnos (resistiu: imune na cena)",
  ef: ["medo 3 mente"],
  desc: `O conjurador cria diante do alvo uma ilusão baseada em algo que ele teme. O alvo deve realizar um teste de Mente: caso falhe, a ilusão aplica Medo durante 3 turnos, na manutenção. Caso obtenha sucesso, percebe a natureza ilusória da manifestação e torna-se imune a esta conjuração pelo restante da cena.
  - Especial: a forma assumida pela ilusão depende do alvo; o Mestre determina sua aparência com base no que a criatura conhece ou teme. Criaturas incapazes de sentir medo são imunes a esta magia.`
});
S("C", "lua", "Selvageria Lupina", {
  f: "Lua cheia que surge no céu, desperte a raiva latente e a faça transbordar!!", c: 5, al: 4, cj: "Rápida", d: 12, n: "Experiente", sum: "3 Fúria (5 e sem teste à noite)",
  ef: ["furia 3 mente"],
  desc: `Exclusivo para Erankos Caninos. A força da lua desperta a besta interior e, caso o alvo falhe em um teste de Mente, ele será afetado por 3xFúria.
  - Caso conjurada durante a noite, não pode ser resistida e aplica dois acúmulos extras.`
});
S("C", "lua", "Orbe Sinistro", {
  f: "Resplendor da lua, pressinta o mal...", c: 1, al: 1, cj: "Rápida", d: 9, n: "Novato", sum: "Luz de 3 que arroxeia perto de inimigos fortes",
  rol: ["Alcance da Luz = 3 espaços"],
  desc: `Esta magia é querida pela avó de Mázier Astarion. Conjura uma pequena esfera de luminescência bruxuleante arroxeada que viaja ao lado do conjurador iluminando os arredores. Sua intensidade aumenta conforme inimigos poderosos se aproximam; quanto maior o poder deles, mais arroxeada ela se torna.`
});
// ---- Estrela
S("C", "estrela", "Lapso Temporal", {
  f: "Irrompa o tempo!", c: 6, al: 4, cj: "Rápida", d: 14, n: "Experiente", sum: "2d12+Pot agora e de novo na 1ª ação do alvo",
  rol: ["Dano do Lapso = 2d12+Pot"],
  desc: `Cria um relapso no tempo ativo do alvo, causando dano a um alvo no alcance, que recebe este dano novamente quando executar sua primeira ação. Ao usar essa magia sua iniciativa aumenta em 1.`
});
S("C", "estrela", "Roda Gravitacional", {
  f: "Sofra dentro dessa força opressiva.", c: 3, al: 4, d: 12, n: "Aprendiz", sum: "Área 2x2: Derrubado", ef: ["derrubado 1 corpo"],
  desc: `Conjura uma poderosa força gravitacional sobre uma área 2x2; alvos dentro do local determinado devem fazer um teste de Corpo ou serão Derrubados.`
});
S("C", "estrela", "Barganha Efêmera", {
  f: "...", c: 5, al: 4, cj: "Rápida", d: 13, n: "Aprendiz", sum: "Troca a iniciativa de dois alvos",
  desc: `Troca a iniciativa de dois alvos dentro do alcance no campo de batalha.
  - Esse efeito pode não funcionar em alvos do tipo Boss ou superior.
  - Este efeito não pode ser usado para dar a outro token uma ação completa.`
});
S("C", "estrela", "Pó de Oricalco", {
  f: "Um, dois, três... conserta de uma vez!", c: 1, al: 1, cj: "Rápida", d: 10, n: "Novato", sum: "Conserta; repara 1d4+Sab de Construtos",
  rol: ["Reparo de Construto = 1d4+Sab"],
  desc: `Transforma sua energia em um fino pó prateado luminescente, que repara uma única quebra ou rasgo em um objeto não orgânico que você toca, como um elo de corrente quebrado, duas metades de uma chave quebrada, um manto rasgado ou um recipiente vazando. Contanto que a ruptura não seja maior que 30 cm em qualquer dimensão, você o conserta sem deixar vestígios do dano anterior.
  - Pode reparar fisicamente um item mágico, Mímico, Cimélio ou construto, mas não pode restaurar a magia/mana de tal objeto caso seja perdida.
  - Se o alvo for um Construto, repara até 1d4+Sab de sua Durabilidade.`
});
S("C", "estrela", "Lâmpada Astuta", {
  f: "Cintilar das estrelas, mostre o que há de bom...", c: 1, al: 1, cj: "Rápida", d: 9, n: "Novato", sum: "Luz de 3; brilha perto de tesouros",
  rol: ["Alcance da Luz = 3 espaços"],
  desc: `Conjura uma pequena esfera de luminescência amarela, viva e brilhante, que viaja ao lado do conjurador iluminando os arredores a até 3 espaços. Brilha intensamente quando pressente um tesouro por perto.`
});
// ---- Proibida
S("C", "proibida", "Tentáculos Nefastos", {
  f: "Gaiola trêmula que molda o vago espaço, retire a liberdade daqueles que serão capturados.", c: 8, al: 4, d: 15, n: "Experiente", sum: "Agarra na cruz por 2 rodadas",
  rol: ["Força dos Tentáculos = Pot*10 quilos"], ef: ["agarrado 2"],
  desc: `Conjura braços negros de pura energia negativa que agarram e seguram os inimigos na cruz de um alvo principal, impossibilitando que se movam por 2 rodadas. Inimigos abatidos enquanto agarrados se tornam esferas de sangue, como na magia Força Umbra.
  - Alvos agarrados não podem evadir.
  - Estes braços possuem mãos que podem agarrar e segurar objetos. Caso segurem algum alvo que tente se soltar, os tentáculos possuem Força igual a Pot × 2 do conjurador e erguem Pot × 10 quilos.`
});
S("C", "proibida", "Peste Ígnea", {
  f: "Em brasa e praga, o corpo devora, que a Fúria Selvagem consuma!!", c: 6, al: "Queimados a 4", d: 14, n: "Experiente", el: "calor", sum: "Dobra a Queimadura e vira Fogo Selvagem",
  desc: `Chamas doentias e pegajosas explodem a partir de pequenas centelhas, espalhando-se e queimando tudo à sua volta. Alcance: todos os alvos com Queimadura a até 4 espaços. Um alvo sob o efeito de Queimadura tem os acúmulos dobrados e então transformados em Fogo Selvagem. Essa magia ativa os efeitos de Queimadura nos alvos afetados e depois ativa o Fogo Selvagem ao final da conjuração.`
});
S("C", "proibida", "Vazio Congelante", {
  f: "Resistência finda, imunidade em vão, no abraço do frio, a rendição!", c: 6, al: 4, d: 14, n: "Experiente", el: "frio", sum: "2d6+Pot e Gelo Negro",
  rol: ["Dano = 2d6+Pot"], ef: ["gelonegro 1"],
  desc: `Um gelo sepulcral começa a se formar a partir de pequenos fractais frígidos, congelando até mesmo o imaterial. Aplica no alvo 1 acúmulo de Gelo Negro; alvos sob o efeito de Gelo Negro perdem sua resistência a frio e imunidade a Geladura.`
});
S("C", "proibida", "Sacrifício", {
  f: "Transforme esse sangue no mais pleno poder.", c: 0, al: 4, d: 15, n: "Experiente", sum: "Paga 50% da Energia: dano real do dobro",
  desc: `Custo: 50% da sua Energia Vital máxima. O conjurador sacrifica 50% de sua Energia Vital máxima; durante 2 rodadas esse percentual não pode ser recuperado de nenhuma forma. O alvo recebe o dobro do total sacrificado como dano real.
  - Caso um aliado esteja disposto a sacrificar voluntariamente sua Energia Vital, o conjurador pode usar este recurso para conjurar a magia.
  - Este efeito não pode ser resistido.
  - Este efeito pode trazer de volta alvos caídos e/ou inconscientes com 50% dos PEVs usados.`
});
S("C", "proibida", "Contrato da Agonia", {
  f: "Que a piedade seja retirada.", c: 4, al: 3, d: 13, n: "Aprendiz", sum: "Vínculo de dor (50%) por 3 rodadas",
  desc: `Você vincula sua essência à de um inimigo. Durante 3 rodadas, sempre que você sofrer dano o inimigo sofre 50% do dano, e sempre que o inimigo sofrer dano você sofre 50% do dano.
  - Não pode reduzir o dano a 0 (sempre passa pelo menos 1).
  - Não replica dano refletido (evita loop infinito).
  - O efeito termina se um dos dois cair.`
});
// ---- Cura
S("C", "cura", "Mortalha de Benu", {
  f: "Oh perpétuo fogo da vida, habite aqui...", c: 5, al: 4, d: 15, n: "Experiente", sum: "Cura e 3 Regeneração; Queimadura vira Regeneração",
  ef: ["regeneracao 3"],
  desc: `Uma poderosa chama cauterizante aplica cura imediata e reativa as capacidades regenerativas do alvo, que recebe 3xRegeneração, recuperando sua Energia Vital a cada manutenção.
  - Se o alvo estiver com acúmulos de Queimadura, estes são convertidos em acúmulos de Regeneração.`
});
S("C", "cura", "Brisa Fresca", {
  f: "Ó brisa gentil, suavize nossa dor!", c: 3, al: 4, d: 13, n: "Aprendiz", sum: "Cura 1d4+Sab e 3 Álgido (não em si)",
  rol: ["Cura Imediata = 1d4+Sab"], ef: ["algido 3"],
  desc: `Uma gentil brisa geladinha e transparente circunda o alvo, curando-o levemente e aplicando 3xÁlgido.
  - Não pode ser usada sobre si mesmo.`
});
S("C", "cura", "Bálsamo", {
  f: "Remova a decomposição alocada", c: 2, al: 4, cj: "Rápida", d: 12, n: "Aprendiz", sum: "Remove Veneno, Sangramento, Choque; cura 1d4+Pot",
  rol: ["Cura Administrada = 1d4+Pot"],
  desc: `Partículas mágicas, como gotas de seiva vital da própria terra, são administradas ao corpo do alvo. Essas partículas têm efeitos semelhantes a um soro curativo, removendo Veneno, Sangramento, Choque e Espirro. Além de purificar, a seiva restaura um pouco da Energia Vital do alvo.
  - Esta magia remove efeitos negativos de si mesmo, porém não aplica o valor de cura em seus PEVs.`
});
S("C", "cura", "Remanso", {
  f: "Dor da alma, em sombra se dissolve.", c: 2, al: 4, cj: "Rápida", d: 12, n: "Aprendiz", sum: "Remove Sangramento, Desorientar, Enraizado, Ofuscado; cura 1d4+Pot",
  rol: ["Cura Administrada = 1d4+Pot"],
  desc: `Esta magia invoca o poder suave e restaurador da Lua para acalmar a mente, reparar danos espirituais e promover uma cura que transcende o físico, atuando nas camadas mais profundas do ser. Ela se manifesta como uma ilusão de conforto que se torna realidade para o corpo e a alma, curando os estados de Sangramento, Desorientar, Enraizado e Ofuscado.
  - Esta magia remove efeitos negativos de si mesmo, porém não aplica o valor de cura em seus PEVs.`
});
// ---- Proteção
S("C", "protecao", "Véu Protetor", {
  f: "Proteção geométrica, envolva com seu manto!", c: 2, al: 4, cj: "Rápida", d: 12, n: "Aprendiz", sum: "1 Véu", ef: ["veu 1"],
  desc: `Ergue um véu protetor de energia translúcida que nega o próximo efeito negativo simples que afetar este alvo. Assim que o efeito negativo é absorvido, o véu se desfaz.`
});
S("C", "protecao", "Bafagem Protetora", {
  f: "Correntes ríspidas, tornem-se meu baluarte!", c: 5, al: 4, cj: "Rápida", rx: true, d: 16, n: "Experiente", el: "frio", sum: "Barreira 2d4+Sab; armas Vetoriais −1d",
  rol: ["Durabilidade do Escudo = 2d4+Sab"],
  desc: `Pode ser usada como Reação. Uma força protetora envolve um aliado, concedendo um escudo de ar gelado com pequena durabilidade. Esse escudo ajuda a desviar golpes feitos por armas Vetoriais: o acerto delas contra o alvo é reduzido em 1d enquanto o escudo durar.
  Notas do GM: criaturas que atacam este escudo forçam o ar da bafagem a se tornar mais quente e recuperar algumas feridas do usuário; projéteis e inimigos Voadores têm sua força reduzida pela metade.`
});
S("C", "protecao", "Tapume de Kelpie", {
  f: "Que a defesa arcana do corcel aquático te envolva!", c: 5, al: 4, cj: "Rápida", rx: true, d: 16, n: "Experiente", sum: "Barreira 1d8+Sab; armas de Haste −1d",
  rol: ["Barreira de Algas = 1d8+Sab"],
  desc: `Pode ser usada como Reação a um ataque. Um véu protetor, similar à pele escamosa e impenetrável de um Kelpie, envolve o alvo. Este invólucro translúcido, mas vigoroso, fortalece a defesa e desvia ataques, dissipando a força dos golpes como a água que se recusa a ser aprisionada: o acerto de Armas de Haste contra o alvo é reduzido em 1d. Concede Barreira e respiração aquática.`
});
S("C", "protecao", "Kyrie Eleison", {
  f: "Terra mater, tenha piedade!", c: 3, al: 4, cj: "Rápida", rx: true, d: 9, n: "Novato", sum: "Reduz o próximo dano em 1d4",
  desc: `Pode ser usada como Reação. Você invoca uma bênção em nome da proteção. Um alvo dentro do alcance brilha com uma luz branca fraca. Na próxima vez que a criatura sofrer dano, ela rola um d4 e reduz o dano pelo resultado. O feitiço então termina.`
});
S("C", "protecao", "Kyrie Profanum", {
  f: "Que a piedade seja retirada.", c: 3, al: 4, cj: "Rápida", rx: true, d: 11, n: "Novato", sum: "Reduz o próximo dano em 1d4 e devolve",
  desc: `Pode ser usada como Reação. Você envolve um alvo em uma luz pálida e instável. Na próxima vez que a criatura sofrer dano, role 1d4 e reduza o dano pelo resultado; o mesmo valor é causado de dano a quem a feriu.`
});
// ---- Ruína
S("C", "ruina", "Mordida do Wendigo", {
  f: "Vil besta cruel, mostre suas presas!!", c: 4, al: 1, cj: "Rápida", d: 14, n: "Novato", sum: "2 Anti-Cura", ef: ["anticura 2"],
  desc: `Conjura uma grande mandíbula de fera que desfere uma mordida gigante diversas vezes sobre o alvo; o ferimento empesteia o alvo, dificultando que seja curado e aplicando 2xAnti-Cura.
  - Essa magia regenera PEVs de inimigos do tipo Morto-Vivo.`
});
S("C", "ruina", "Cobra", {
  f: "Estagnação venômica, usufrua deste ser!", c: 2, al: 4, cj: "Rápida", d: 11, n: "Novato", sum: "3 Veneno", ef: ["veneno 3 corpo"],
  desc: `Conjura energia nociva que se materializa na forma de uma serpente que sibila antes de avançar sobre o alvo e alojar um efeito corrosivo dentro de seu corpo, que faz com que ele se sinta enfraquecido, infligindo 3xVeneno caso falhe em um teste de Corpo.`
});
S("C", "ruina", "Anátema", {
  f: "Nitescência sombria, remova o poder desta morada...", c: 3, al: 4, cj: "Rápida", d: 11, n: "Aprendiz", sum: "3 Maldição", ef: ["maldicao 3 mente"],
  desc: `Roga uma maldição que se aloja na arma do alvo. Induz 3xMaldição caso o alvo falhe em um teste de Mente.
  - A Benção remove este efeito.`
});
S("C", "ruina", "Névoa Fétida", {
  f: "Morcego, ratazana, baratinha e companhia, chegou a hora da...", c: 3, al: 4, d: 12, n: "Aprendiz", sum: "Névoa 3x3: 3 Fedorento", ef: ["fedorento 3"],
  desc: `Criada por Guirbo, o mago kobold. Uma névoa cinzenta e espessa eleva-se de um ponto à sua escolha; a nuvem é fedorenta, e alvos dentro dela são afetados por 3xFedorento.
  - A névoa pode ser dispersada por ventos fortes ou mágicos.`
});
S("C", "ruina", "Glifo da Paralisia", {
  f: "O conjurador apenas desenha o glifo", c: 2, al: 0, cj: "Rápida", d: 11, n: "Novato", sum: "Glifo oculto 2x2: 2 Enraizado", ef: ["enraizado 2 corpo"],
  desc: `Cria um glifo básico cerúleo em uma área 2x2 que, ao ser criado, perde sua cor, ficando praticamente invisível a olhos destreinados (o teste de Percepção deve ser igual ou superior ao teste do conjurador). Alvos que passam por suas bordas devem fazer um teste de Corpo ou receberão 2 acúmulos de Enraizado.
  - O glifo pode afligir até 2 alvos.
  - Caso o glifo não seja acionado em 3 rodadas, ele desaparece.`
});

// ===================================================================================================== Ranque B
// ---- Sol
S("B", "sol", "Espadas Prismáticas", {
  f: "Ressoam, oh luzes celestes de todas as cores!", c: 3, al: 4, d: 13, n: "Experiente", sum: "Até 7 lâminas de 1d2+Pot/2 que ignoram barreiras",
  rol: ["Dano por Lâmina = 1d2+Pot/2"],
  desc: `Custo: 3 + 1 por espada criada. Dificuldade: 13 + 1 por espada. O conjurador cria até 7 imagens de luz em formato de lâminas que pairam pelo céu. Cada espada é única e contém variações de cores derivadas do prisma (vermelho, laranja, amarelo, verde, anil, azul e roxo). No momento da conjuração o conjurador declara quantas espadas criará, paga o custo escalonado e faz o teste apropriado.
  - O dano das lâminas não pode ser reduzido com barreiras.
  - Alvos atingidos por 3 lâminas recebem 3xOfuscado, a menos que passem em um teste de Mente (a dificuldade aumenta em +1 por lâmina lançada).
  - Alvos atingidos por 5 lâminas recebem também 3xFrágil, a menos que passem em um teste de Corpo.
  - Alvos atingidos por 7 lâminas recebem também 3xSilêncio. Este efeito não pode ser resistido.`
});
S("B", "sol", "Explosão de Fogo", {
  f: "Oh incandescente pilar de chamas, aniquile a escória perante mim.", c: 4, al: 4, d: 13, n: "Aprendiz", el: "calor", sum: "2d8+Pot×2; 1d8+Pot×2 em 3x3; 3 Queimadura",
  rol: ["Dano ao alvo principal = 2d8+Pot*2", "Dano aos alvos secundários = 1d8+Pot*2"], ef: ["queimadura 3 corpo"],
  desc: `Com um estalar de dedos uma fagulha cresce até uma pequena esfera flamejante do tamanho de uma bola de tênis na palma de sua mão; sutilmente a esfera flutua até o alvo e, ao colidir, explode em um pilar de chamas em uma área de 3x3 ao redor do alvo primário, aplicando 3xQueimadura caso falhem em um teste de Corpo.`
});
S("B", "sol", "Muro de Fogo", {
  f: "Erga-se, escudo do senhor das chamas.", c: 4, al: 4, d: 13, n: "Aprendiz", el: "calor", sum: "Linha 5x1 de fogo: 2d8+Pot×2 e empurra",
  rol: ["Dano do Muro = 2d8+Pot*2"],
  desc: `Efeito de Terreno. Cria uma barreira de fogo em uma linha 5x1; aqueles que tocarem na barreira passando por ela recebem dano e são empurrados para trás caso falhem em um teste de Corpo. Pode empurrar 1 espaço adicional por ponto de Mana gasto.
  - Projéteis que passam pela muralha aplicam 2xQueimadura.
  - Não pode ser conjurada sobre um alvo, apenas em espaços não ocupados.`
});
S("B", "sol", "Lauda Odara", {
  f: "Salve, oh grande juiz Rhomir Odar, detentor da espada de fogo, com fogo sagrado o profano recuse!", c: 6, al: 4, d: 16, n: "Experiente", sum: "3 Benção e 3 Ardor",
  ef: ["bencao 3", "ardor 3"],
  desc: `Após entoar um louvor a Rhomir Odar, imbui a arma escolhida com o poder de expelir a magia profana e mística, fazendo com que ela brilhe com um fogo dourado sagrado capaz de rechaçar todo o mal. Aplica 3xBenção e 3xArdor sobre um alvo à sua escolha.`
});
S("B", "sol", "Moção Fotométrica", {
  f: "Viajante da coroa solar, transporte-me pelo horizonte.", c: 5, al: "Você e alvos a 2", cj: "Total", d: 16, n: "Experiente", sum: "Teleporte ao ponto de retorno",
  desc: `Uma das magias de São Kaliki, o santo do sol. Custo: 5 + 2 por pessoa transportada.
  No primeiro uso, esta magia marca um local como ponto de retorno. Usos futuros permitem ao usuário escolher, em número igual à sua Sabedoria, alvos próximos (a até 2 espaços) que estejam de acordo, e transformá-los em pequenas luminescências que são recolhidas e transportadas para o ponto marcado. Por depender do sol, não funciona na ausência dele.
  - O ponto de retorno não pode estar a mais de Sab × 5 km; caso contrário, leva todos para o local mais próximo possível do ponto de retorno nesta distância.
  - Um novo ponto de retorno pode ser criado a qualquer momento mediante a declaração do conjurador.`
});
// ---- Céu
S("B", "ceu", "Lança Silenciosa de Zéfiro", {
  f: "Manifeste-se em sua serenidade a haste que perfura o céu.", c: 5, al: 4, d: 15, n: "Experiente", sum: "2d6+Pot×2 e Silêncio",
  rol: ["Dano da Lança = 2d6+Pot*2"], ef: ["silencio 1 corpo"],
  desc: `Molda em suas mãos uma lança feita com fios de vento e ar tremulante para lançar sobre um inimigo. Caso o inimigo falhe em um teste de Corpo, será afligido por Silêncio.`
});
S("B", "ceu", "Descarga Elétrica", {
  f: "Nuvem escura do céu tempestuoso, libere suas lâminas!", c: 3, al: 0, d: 13, n: "Aprendiz", el: "eletrico", sum: "1d6+For×2 ao redor; espalha o seu Choque",
  rol: ["Dano do Raio = 1d6+Força*2"],
  desc: `Propaga uma descarga elétrica em uma área ao seu redor que causa dano a alvos no alcance e a alvos adjacentes aos mesmos.
  - Caso o conjurador esteja sob efeito de Choque, propaga o efeito aos alvos que falharem em um teste de Mente e remove o efeito de si.`
});
S("B", "ceu", "Leque de Adagas", {
  f: "Sombras vorazes espreitam em seu silêncio gelado", c: 3, al: 0, cj: "Rápida", d: 10, n: "Novato", el: "frio", sum: "Adagas de prontidão: 3 × 1d4+Pot/3",
  rol: ["Dano por Adaga = 1d4+Pot/3"],
  desc: `Cria uma sequência de adagas de ar frio condensado que flutuam perto de você, de prontidão. Quando um inimigo aparece no alcance 4, as adagas ativam e avançam ao mesmo tempo contra esse inimigo, perfurando-o e causando dano 3 vezes.
  - Somente um grupo de Leque de Adagas pode estar ativo por vez.`
});
S("B", "ceu", "Desejo de Urano", {
  f: "Céu partido, obedeça o meu comando e transforme-se", c: 4, al: 0, cj: "Total", d: 14, n: "Experiente", sum: "Controla o clima (7,5 km)",
  desc: `Efeito de Clima. Utilizando um orbe que abriga uma poderosa tempestade, você toma controle do clima numa área de 7,5 quilômetros pela duração. Você deve estar ao ar livre para conjurar essa magia; mover-se para um lugar sem visão clara do céu termina a magia prematuramente. Quando você conjura essa magia, muda as condições climáticas atuais, que são determinadas pelo Mestre com base no ambiente e na estação: precipitação, temperatura e vento. Leva 1d4 rodadas para as novas condições fazerem efeito. Quando a magia termina ou o globo é guardado, o clima gradualmente volta ao normal.`
});
S("B", "ceu", "Emissário de Notus", {
  f: "Oh agito das folhas, concedei-nos a tua celeridade!", c: 5, al: 0, d: 14, n: "Aprendiz", sum: "3 Furor em área 3; desfaz gases",
  ef: ["furor 3"],
  desc: `Ao agitar suas mãos e corpo, o conjurador comanda os ventos, que espiralam ao redor levantando folhas verdes e secas para acelerar aqueles ao seu redor em uma área de 3, concedendo 3xFuror a todos na área.
  - Gases e cheiros são desfeitos sem resistência.`
});
S("B", "ceu", "Armadura Elétrica", {
  f: "Cubra-me com a vontade do senhor do trovão.", c: 5, al: 0, d: 15, n: "Experiente", el: "eletrico", sum: "3 rodadas: descarga em quem o golpeia; relâmpago",
  rol: ["Dano do Raio Emitido = 2d8+Pot*2"],
  desc: `Aperfeiçoada por Violeta, o relâmpago alvo-carmesim. Cria ao redor de si mesmo uma poderosa armadura galvânica que emite raios constantes por 3 rodadas. Ao ser atingido por qualquer ataque ou magia corpo a corpo, a armadura libera uma descarga elétrica a todos os alvos a 1 espaço de você; funciona como a magia Raio da Fenda, causando dano e aplicando Choque.
  - Enquanto revestido, o conjurador é considerado sob efeito de Choque, porém não é afetado por danos extras advindos deste efeito.
  - Quando uma ação hostil for declarada, mas antes que se rolem os dados, o usuário pode pagar 10 de recursos para se transformar temporariamente em um relâmpago e se transportar um número de espaços igual à sua Potência na direção que quiser.`
});
// ---- Terra
S("B", "terra", "Lágrimas de Pedra", {
  f: "Sublime a dor petrificada, que o solo verta teu pranto!", c: 10, al: 4, d: 15, n: "Experiente", sum: "3 rochas de 2d6+Pot×0,5 em alvos aleatórios",
  rol: ["Dano por Rocha = 2d6+Pot/2"],
  desc: `Magia criada por Apologia, da Ordem da Mortalha. Aglomera sedimentos rochosos espalhados pelo campo de batalha até o tamanho de pedregulhos pontudos, que despencam sobre alvos dispersos. Cada uma das três pedras cai sobre um alvo aleatório; se houver apenas um alvo, todas as rochas despencam sobre ele.`
});
S("B", "terra", "Farpas Mandrágora", {
  f: "Veias escuras da natureza, dilacerem meu inimigo...", c: 4, al: 0, d: 12, n: "Aprendiz", sum: "Linha 5: 3 folhas de 1d4+Pot×0,5 e Sangramento",
  rol: ["Dano por Folha = 1d4+Pot/2"], ef: ["sangramento 1 corpo"],
  desc: `Cria três folhas verdes laminadas com fios que cortam como navalhas; elas voam até os inimigos em uma linha de 5, retalhando-os 3 vezes e aplicando 1xSangramento por folha acertada caso o alvo falhe em um teste de Corpo.
  - Alvos afligidos por Enraizado não podem se defender nem do dano nem do efeito.`
});
S("B", "terra", "Super Derretimento", {
  f: "Das profundezas da terra o senhor do fogo se ergue, liquefaça este solo impuro e manifeste a sua destruição!", c: 10, al: 0, d: 14, n: "Experiente", el: "calor", sum: "Poço derretido 3x3: 2d12+Pot×2 por manutenção",
  rol: ["Dano na manutenção = 2d12+Pot*2"],
  desc: `Magia aperfeiçoada por Ptá, o Herdeiro do Grito. Efeito de Terreno. Causa a uma área de 3x3 um poderoso e intenso calor, capaz de derreter objetos e tudo que esteja nessa área, transformando-a em um poço de líquido derretido escaldante.
  - Objetos que possuam durabilidade sofrem o triplo do dano.
  - A poça seca em 3 rodadas, transformando-se em terreno sólido e atravessável.`
});
S("B", "terra", "Borrasca de Areia", {
  f: "Fragmentos eternos, dancem ao som de tambores...", c: 5, al: 4, d: 14, n: "Aprendiz", sum: "Tempestade 5x5: Ofuscado e Pot penetrante",
  ef: ["ofuscado 1"],
  desc: `Efeito de Clima. Cria uma tempestade de areia que toma conta de uma área 5x5. Alvos dentro da área têm sua visibilidade reduzida, sendo afligidos por Ofuscado, e recebem dano penetrante igual à Potência do conjurador a cada rodada que permanecerem na área.`
});
S("B", "terra", "Totem do Dao", {
  f: "Oh rochedo sólido e gentil, sua aparição renova nossas esperanças...", c: 6, al: 4, d: 16, n: "Experiente", sum: "Pilar que dá Gaia aos adjacentes",
  rol: ["Durabilidade do Totem = 10+Sab*2"],
  desc: `Efeito de Terreno. Cria um pilar de rocha ancestral com runas esverdeadas entalhadas. Alvos adjacentes ao rochedo são encorajados a resistir a um efeito mortal, recebendo o efeito Gaia.`
});
S("B", "terra", "Esfinge Vítrea", {
  f: "Maravilha do mundo antigo, orne com zibelina, adorne com ouro e componha o mais belo cárcere.", c: 5, al: 4, d: 15, n: "Experiente", sum: "Pirâmide prende o alvo por 3 rodadas",
  rol: ["Durabilidade da Pirâmide = 10+Sab*5"],
  desc: `Efeito de Terreno. Cria uma pirâmide de vidro e ouro, completamente transparente e cristalina, constantemente circundada por uma espiral de areia ao redor do alvo, impossibilitando que ele fuja ou se mova dali por 3 rodadas. Todas as magias conjuradas sobre a pirâmide têm seu efeito reduzido pela metade.`
});
// ---- Água
S("B", "agua", "Névoa Misteriosa", {
  f: "Véu escuso e molhado, cubra-nos!", c: 3, al: 1, d: 13, n: "Aprendiz", sum: "Névoa que avança: aliados Ocultos, inimigos 1d6+Pot",
  rol: ["Dano da Névoa = 1d6+Pot"],
  desc: `Efeito de Terreno. Condensa umidade em uma área 2x2 numa neblina que avança 2 espaços por rodada para a frente do conjurador por 3 rodadas. Aliados e o conjurador permanecem Ocultos enquanto dentro da névoa e não realizarem nenhuma ação (salvo movimentação). Inimigos dentro da névoa recebem dano a cada manutenção.`
});
S("B", "agua", "Cólera do Mar", {
  f: "Reverta o curso das águas e esmague os céus!", c: 7, al: 0, d: 15, n: "Experiente", sum: "Vórtice 2x2: 2d8+Pot×2 (+1d abaixo de 50%); Molhado",
  rol: ["Dano do Pilar = 2d8+Pot*2"], ef: ["molhado 1"],
  desc: `Tocando o chão com suas mãos, o conjurador afoga inimigos em meio a um vórtice de água salgada comprimida em uma área 2x2 ao seu redor. Se o alvo estiver com menos da metade de seus PEVs máximos, recebe +1d de dano. Alvos atingidos se tornam Molhados.`
});
S("B", "agua", "Pó de Diamante", {
  f: "Joias de cristal de gelo, transformem-se em adagas de pura convicção...", c: 4, al: 1, d: 14, n: "Aprendiz", el: "frio", sum: "Cone 1-3-5: 2d8+Pot×2; Congela com 3 Geladura",
  rol: ["Dano dos Cristais = 2d8+Pot*2"], ef: ["congelado 1 corpo"],
  desc: `Um portal gelado se abre acima dos alvos e cria diversas lanças de gelo que voam causando dano a um alvo no alcance e se partindo em uma área de cone 1-3-5 à frente do conjurador.
  - Caso o alvo possua 3 acúmulos de Geladura ou mais, o efeito é promovido para Congelado caso falhe em um teste de Corpo.`
});
S("B", "agua", "Aço Hecatonquíro", {
  f: "Profunda forja da terra, ungi-vos meu corpo com seu toque de aço...", c: 5, al: 0, d: 15, n: "Experiente", sum: "Barreira 10+Sab×3; −3 Defesa; imune a crítico",
  rol: ["Durabilidade do Aço Líquido = 10+Sab*3"],
  desc: `O conjurador se rodeia com um fluxo de metal líquido flutuante que pode criar vários braços inábeis, que se formam e se retraem na massa de metal derretido ao seu redor protegendo pontos cegos, concedendo uma barreira poderosa, mas deixando-o mais pesado.
  - Enquanto durar o aço líquido, você tem redutor de −3 em seus testes de Agilidade e em sua Defesa; no entanto, testes para resistir a efeitos de Corpo adicionam sua Sabedoria (ou +3, o que for maior).
  - Para manter o efeito, metade do custo deve ser paga na manutenção.
  - O portador se torna imune aos efeitos adicionais de danos críticos.`
});
S("B", "agua", "Arauto da Chuva", {
  f: "Que sua dança traga alegria além da tempestade...", c: 10, al: 0, cj: "Total", d: 18, n: "Experiente", sum: "Chuva que cura todos os aliados por 3 rodadas",
  rol: ["Cura da Chuva = 3d4+Sab*2"],
  desc: `Efeito de Clima. Você estende um dos braços para cima enquanto gotículas de água se agregam do ar, tornando-se uma forma serpentina que espirala ao seu redor ascendendo aos céus; após um rugido ela atinge o ápice e se transforma em uma chuva revigorante que restaura todos os aliados no campo de batalha durante 3 rodadas.
  - O conjurador recupera apenas metade do valor.`
});
S("B", "agua", "Transfusão Sanguínea", {
  f: "Éter rubro, da fonte ao necessitado, que a essência se transmute!", c: 3, al: 1, cj: "Rápida", d: 11, n: "Novato", sum: "Dá PEV: o alvo recupera o dobro",
  desc: `Custo: 3 + variável. Você infunde uma criatura que toca com vida, despojando-se de seu próprio sangue e fazendo com que o alvo recupere o dobro dos pontos de vida gastos. Caso o alvo esteja com pontos negativos e tenha a mesma herança sanguínea que você, ele restaura o triplo.`
});
// ---- Lua
S("B", "lua", "Lume do Julgamento", {
  f: "Oh chama pura e imaculada, julgue o pecador que adiante de mim está...", c: 5, al: 4, d: 15, n: "Experiente", sum: "Karma: julga as ações na manutenção",
  ef: ["karma 3"],
  desc: `Confere uma chama espiritual a um alvo que não seja o conjurador, concedendo-lhe 3xKarma. Esta chama permanece adormecida até o final da rodada e somente durante a manutenção se reacende e envolve o alvo, aplicando um efeito dependendo de suas ações.
  - Caso o alvo não tome nenhuma ação, os recursos são devolvidos ao conjurador.`
});
S("B", "lua", "Vivência Histórica", {
  f: "Reconte os eventos do passado...", c: 5, al: 4, d: 12, n: "Aprendiz", sum: "Ilusão que reencena o passado do lugar",
  desc: `Este feitiço permite ao conjurador criar uma ilusão azulada, brilhante e semirrealista que encena eventos que aconteceram no passado, porém apenas eventos que aconteceram na área em que o feitiço foi lançado. A ilusão mostra estruturas e objetos como eram, bem como as pessoas que estiveram lá e suas ações. A ilusão é capaz de recriar sons e repetir o que foi dito durante aquele evento.`
});
S("B", "lua", "Miragem Estática", {
  f: "Que a ilusão confunda, que o olhar engane, pois a Miragem Estática agora se expande.", c: 5, al: 4, d: 14, n: "Aprendiz", sum: "Réplicas imóveis de si ou de um objeto",
  desc: `Versão de Ranque B do Eco Silencioso. O conjurador replica a sua forma ou a de um objeto um certo número de vezes (até a sua Potência). As imagens são imóveis (mas podem adotar diferentes poses), possuem as mesmas características físicas do alvo replicado, porém não herdam os efeitos mágicos de seus equipamentos nem as habilidades e magias conjuradas sobre o conjurador; o conjurador, porém, pode conjurar suas magias a partir delas.`
});
S("B", "lua", "Explosão Mental", {
  f: "", c: 3, al: 0, d: 14, n: "Aprendiz", sum: "1d10+Pot×2 a 2 de você; 2 Desorientar; Pesadelo em quem dorme",
  rol: ["Potência da Explosão = 1d10+Pot*2"], ef: ["desorientar 2 mente"],
  desc: `Esta magia não possui encantamento, apenas um brado quando é disparada. Dispara uma onda de energia mental concentrada que causa dano a alvos a até dois espaços de você. Alvos acertados ficam com 2xDesorientar, tendo sua mente quebrada e suas ideias desarranjadas, caso falhem em um teste de Mente.
  Notas do GM: caso o alvo esteja sob efeito de Sonolento, ativa um novo efeito, Pesadelo.`
});
S("B", "lua", "Fragmentação da Alma-Eco", {
  f: "Na dualidade do ser, a essência se quebra.", c: 6, al: 4, d: 15, n: "Experiente", sum: "3d8+Pot (dobro em espíritos) e Desalmado",
  rol: ["Dano da Fragmentação = 3d8+Pot"], ef: ["desalmado 1"],
  desc: `O conjurador atinge a essência espiritual de um alvo, não seu corpo físico diretamente. A magia provoca uma sensação aterrorizante de que sua alma está se fragmentando ou se desprendendo do corpo, causando dano psíquico massivo, pois a própria noção de existência do alvo é atacada, e o deixa Desalmado. O alvo pode não sentir dor física, mas uma angústia existencial profunda e paralisante.
  - Se o alvo for um espírito ou criatura etérea, o dano é dobrado.`
});
// ---- Estrela
S("B", "estrela", "Gume Espartano", {
  f: "Sangue e aço, a fúria avança!", c: 4, al: 1, d: 14, n: "Experiente", sum: "Cone 1-3-5: 2d8+For×2; abates dão 3 Fúria",
  rol: ["Dano do Gládio = 2d8+Força*2"],
  desc: `Você conjura um gládio de bronze escuro emanando uma aura de fúria vermelha e incandescente. Ao ser empunhada, a lâmina pulsa com sede de sangue, estendendo seu alcance em um cone de pura selvageria. Alvos varridos por este efeito são despedaçados, seus corpos explodindo em uma chuva de sangue incandescente e brasas fumegantes. A cada abate você é banhado pela glória da batalha, aplicando sobre si 3xFúria.
  - Caso opte, pode também usar uma ação rápida e pagar o custo novamente para receber 5xBravura, ampliando ainda mais seu poder destrutivo.`
});
S("B", "estrela", "Arco Celeste de Atalanta", {
  f: "Luz do além, guia minha flecha!", c: 4, al: "4/6", cj: "Normal", d: 14, n: "Experiente", sum: "1d10+Pot×2; carregada: alcance 6 e Derrubado",
  rol: ["Dano da Flecha = 1d10+Pot*2"],
  desc: `Conjuração Normal (ou Total, carregada). Você cria um arco de luz azulada que se projeta à sua frente; ao puxar a corda, uma flecha de puro poder astral começa a se formar para ser disparada em linha, acertando o primeiro alvo no caminho.
  - Esta magia pode ser carregada usando sua ação rápida para produzir uma flecha ainda mais poderosa, capaz de aplicar Derrubado caso o alvo falhe em um teste de Corpo, e com alcance 6.`
});
S("B", "estrela", "Colisão Planetária", {
  f: "Oh incontáveis corpos cadentes, venham!", c: 5, al: 0, d: 15, n: "Experiente", sum: "2d12+Pot×2 a 2 de você; +1d por uso no combate",
  rol: ["Dano do Planetoide = 2d12+Pot*2"],
  desc: `Cria uma distorção do fluxo espacial sobre si mesmo, por onde pequenos planetoides despencam, causando dano aos alvos a até 2 espaços. Para cada uso subsequente, até um máximo de +3d, esta magia arremessa mais planetoides, ganhando +1d em seu dano.
  - O efeito é reiniciado quando o combate se encerra ou um novo combate se inicia.`
});
S("B", "estrela", "Diadema Áurico", {
  f: "Gigantesco acervo de estrelas que adornam o firmamento, tornem-se a prova da supremacia celeste.", c: 5, al: 4, d: 15, n: "Experiente", sum: "+10 de Disciplina na próxima magia",
  desc: `Conjura sobre o alvo uma tiara de pequenas estrelas que sobrevoam sua cabeça, aumentando a Disciplina em 10 para a próxima magia a ser conjurada.
  - Enquanto sob efeito do Diadema, o alvo pode prever a sua sorte ou a de outros através das estrelas de um céu noturno. Nem sempre a revelação é clara, mas sempre será verdadeira. Após o uso o diadema desaparece.`
});
S("B", "estrela", "Portal", {
  f: "Onde o olho vê engano e incerteza, minha verdade surge, em tua clareza.", c: 8, al: 6, d: 16, n: "Experiente", sum: "Par de portais (10 espaços) por 1 rodada",
  desc: `Cria um par de portais que permite a passagem de um ponto para outro e dura uma rodada. Ao passar pelo portal, o alvo é transportado diretamente de um portal para o outro. Entrar no portal não consome a ação de movimento em sua totalidade.
  - A distância entre um portal e outro é de até 10 espaços.
  - Você também pode criar um portal para uma área segura que conheça.`
});
S("B", "estrela", "Companhia", {
  f: "O invisível véu agora se parte, no meu desejo, o novo lugar me reparte.", c: 20, al: 0, cj: "Total", d: 16, n: "Experiente", sum: "Teleporta você e Sab×2 alvos",
  desc: `A segunda parte da magia muda conforme o destino. Possibilita teleportar você e até Sab × 2 alvos que estejam a até 10 espaços para um dos destinos abaixo, adicionando uma das frases à conjuração:
  1 - "Lugar Familiar" ("...No meu desejo, ao eco do lar me reparte."): um lugar onde você já esteve diversas vezes; basta dizer o nome do lugar.
  2 - "Destino Falso" ("...No meu desejo, ao acaso da sombra me reparte."): um local totalmente aleatório, mas ainda neste plano.
  3 - "Local Seguro" ("...No meu desejo, à sombra que segue me reparte."): um local considerado seguro, ou os braços de alguém, quem sabe...
  4 - "Berço deste objeto" ("...No meu desejo, à fonte que o criou me reparte."): o lugar da criação de um objeto que esteja segurando (Notas do GM).
  Todos os pertences e objetos dos transportados são levados juntamente com eles.`
});
// ---- Proibida
S("B", "proibida", "Fogo Frio", {
  f: "Queima e congela, o espírito esmaga, pois a dor da sombra em feixe se propaga!", c: 8, al: 5, d: 15, n: "Experiente", sum: "2 feixes de 4d4+Pot; 2 Queimadura e 1 Geladura",
  rol: ["Dano por Feixe = 4d4+Pot"], ef: ["queimadura 2 mente", "geladura 1 mente"],
  desc: `Libera dois feixes de chamas espectrais que destroem, queimam e até mesmo congelam tudo que tocam; essas chamas são criadas através de uma magia opressiva e estranhamente melancólica. As chamas causam 2 acúmulos de Queimadura e 1 de Geladura ao atingir um alvo que falhe em um teste de Mente; os feixes podem alvejar alvos diferentes ou o mesmo alvo.
  - O dano dessa magia ignora resistência aos arcanos de Sol e Céu.`
});
S("B", "proibida", "Flama Infernal", {
  f: "Julgai-os, oh grande devorador, para que sofram em sua deliberação nefasta!", c: 4, al: 4, d: 14, n: "Aprendiz", el: "calor", sum: "2d8+Pot em linha de 3 para cada lado; 6 Queimadura no sagrado",
  rol: ["Dano Corrupto = 2d8+Pot"], ef: ["queimadura 6 corpo"],
  desc: `Causa dano através da deturpação do fogo infernal, a até 3 espaços para cada lado em linha, no eixo X ou Y do alvo principal.
  - Alvos do tipo sagrado ou das heranças Folkas e Deva devem fazer um teste de Corpo ou recebem 6 acúmulos de Queimadura.`
});
S("B", "proibida", "Rebobinar", {
  f: "...", c: 3, al: 3, cj: "Total", d: 15, n: "Experiente", sum: "Volta a Energia e os efeitos ao início do combate",
  desc: `Custo: 3 + 2 por rodada de combate já passada. Retorna a Energia Vital do alvo ao montante que tinha no começo do combate, reiniciando os efeitos que estavam aplicados naquele momento. Pode retroceder objetos no tempo, restaurando sua durabilidade ou estado.
  - Pode ser usado em si mesmo, com 50% de chance.
  - Se usado sobre um alvo à beira da morte, o contador de morte é reiniciado.`
});
S("B", "proibida", "Toque Fantasmagórico", {
  f: "Espíritos da água profunda, desapeguem-se de todo calor.", c: 3, al: 1, cj: "Rápida", d: 13, n: "Experiente", el: "frio", sum: "Geladura a cada ação mantida; 5 = Congelado",
  ef: ["geladura 1 mente"],
  desc: `Conjuração Rápida e depois Contínua. Convence os espíritos da água em um riacho, rio ou lago a expulsar todo o fogo de sua presença, fazendo com que a água congele instantaneamente. A área é congelada aos poucos, como se sofresse Geladura a cada ação em que o conjurador permanece em contato com a superfície; o custo deve ser pago novamente a cada ação, resultando em mais acúmulos, e o alvo recebe Congelado quando os acúmulos chegam a 5.
  - Caso o conjurador faça isso a um ser vivo, este tem direito a um teste de Mente a cada rodada em que estiver exposto ao feitiço.
  - Caso o alvo esteja dormindo ou Sonolento, receberá Pesadelo.`
});
S("B", "proibida", "Buraco Negro", {
  f: "Espaço se curva, o tempo se encolhe, no abraço do nada, a realidade recolhe!", c: 12, al: 6, cj: "Total", d: 17, n: "Mestre", sum: "Puxa 2 em área 5 e 3d10+Pot×2 por 3 rodadas",
  rol: ["Dano do Puxão = 3d10+Pot*2"],
  desc: `Efeito de Campo. Cria uma esfera de gravidade extrema que suga os alvos em uma área de 5, puxando-os 2 espaços para perto de si a toda rodada, por 3 rodadas, causando dano a cada manutenção.
  - Objetos móveis do cenário também são tragados.
  - Você pode usar a si mesmo como centro desta magia; enquanto estiver sob este efeito, não pode se mover.`
});
S("B", "proibida", "Necromancia", {
  f: "Oh utopia de desertos sombrios do plano além, sua vontade perdura por debaixo da tumba de cinzas, eu ordeno que retorne!!", c: 8, al: 4, cj: "Rápida", d: 17, n: "Mestre", sum: "Reergue um caído como Morto-Vivo",
  desc: `Reergue um alvo caído como um morto-vivo; ele renasce como forma zumbi de seu antigo corpo, com 50% de sua antiga Energia Vital. Aliados reerguidos desta forma são considerados mortos-vivos para todos os efeitos e regras. Apesar de não estar diretamente sob o controle do conjurador, um alvo ressuscitado como morto-vivo deve fazer os testes para resistir à magia caso seja alvo dela uma segunda vez.
  - É possível remover o efeito de Zumbi se a Energia Vital do alvo for reduzida a 0.
  - Se conjurada sobre um morto-vivo ativo, este deve fazer um teste de Mente contra o teste do conjurador ou será controlado por ele por 3 rodadas.`
});
S("B", "proibida", "Feitiçaria", {
  f: "Ó primeira fórmula da criação, recorda esta alma de uma forma mais simples. Que a razão se dissolva, que a carne esqueça seu nome e renasça sob uma nova verdade.", c: 10, al: 4, cj: "Total", d: 20, n: "Mestre", sum: "Transforma em Podorna por 3 rodadas",
  desc: `Conjuração Completa. Tenta reescrever a essência de uma criatura, reduzindo-a à forma de uma Podorna. O alvo realiza um teste de Mente contra o teste do conjurador.
  - Falha: o alvo é transformado em uma Podorna por 3 rodadas.
  - Falha Crítica: a transformação torna-se permanente até ser desfeita por uma magia de mesmo nível ou superior.
  - Sucesso: o alvo resiste, mas fica Desorientado até o final do próximo turno.
  Enquanto transformado, o alvo utiliza os atributos de uma Podorna; não pode utilizar magias, técnicas, armas ou habilidades raciais; conserva apenas fragmentos de sua consciência, sendo incapaz de falar ou realizar ações complexas.`
});
S("B", "proibida", "Bruxaria", {
  f: "Que teu azar não seja teu, mas uma corrente que arrasta outros consigo. Que tua dor aprenda a dividir-se como sombra ao meio-dia.", c: 5, al: 4, d: 15, n: "Experiente", sum: "Fogo de Bruxa por 3 rodadas",
  ef: ["fogodebruxa 3"],
  desc: `Aplica uma maldição simbólica sobre um alvo, vinculando sua condição a um eco instável de azar e distorção arcana. Fogo verde e vermelho rodopia o alvo constantemente, aplicando o efeito Fogo de Bruxa por 3 rodadas.`
});
// ---- Cura
S("B", "cura", "Energias Proliferantes", {
  f: "Eu abro mão dos poderes a mim concedidos.", c: 1, al: 4, cj: "Rápida", d: 11, n: "Aprendiz", sum: "Transfere acúmulos benéficos a um aliado",
  desc: `Usando energia latente dos benefícios recebidos, transfere acúmulos de efeitos positivos a um aliado. O número de acúmulos e quais efeitos ficam à escolha do contribuinte; é claro que você só pode dar aquilo que possui.`
});
S("B", "cura", "Vapores Rejuvenescedores", {
  f: "Veios da terra, irrompam em um terno afago.", c: 3, al: 2, d: 13, n: "Aprendiz", sum: "Remove até 3 efeitos negativos do alvo e adjacentes",
  desc: `Efeito de Terreno. A água lava tudo o que é impuro, refrescando e revigorando tudo o que toca em uma linha de 3. Os alvos deste feitiço são instantaneamente revigorados como se tivessem acabado de acordar de uma noite inteira de sono, removendo até 3 efeitos negativos de um alvo e de todos os alvos adjacentes a ele.`
});
S("B", "cura", "Operação Água-Viva", {
  f: "Brilhantes seres do mar, agreguem-se ao meu comando para restaurar o ferido", c: 5, al: 4, d: 16, n: "Experiente", sum: "Área 3x3 que cura 1d4+Sab×2 por manutenção",
  rol: ["Cura das Águas-Vivas = 1d4+Sab*2"],
  desc: `Efeito de Terreno. Envolve uma área de 3x3 com uma luz azulada que produz translúcidas águas-vivas flutuantes, que regeneram as feridas dos que descansam à sua volta. As criaturas curam quando invocadas e novamente a cada manutenção (por 3 rodadas). Esta magia é capaz de curar, com tempo, membros perdidos.`
});
// ---- Proteção
S("B", "protecao", "Muralha de Gelo", {
  f: "Gelo, erga-se!", c: 4, al: 4, d: 14, n: "Aprendiz", el: "frio", sum: "Muralha de 5 espaços (10+Sab cada)",
  rol: ["Durabilidade da Parede = 10+Sab"],
  desc: `O conjurador materializa uma espessa barreira de gelo cristalino que emerge rapidamente do solo ou de uma superfície próxima. A muralha pode ter diferentes formas: desde uma linha reta de 2 espaços para a direita e para a esquerda, para bloquear um avanço, até uma estrutura curvada para cercar inimigos ou proteger aliados. O gelo é magicamente reforçado, tornando-o surpreendentemente resistente a ataques físicos e mágicos por um curto período (3 rodadas).`
});
S("B", "protecao", "Xale Sedoso de Éos", {
  f: "Dai aos meus favoritos o manto tênue que cobre seu semblante de prazer.", c: 7, al: 4, d: 14, n: "Experiente", sum: "Área 2x2: Invisível e 3 Véu",
  ef: ["invisivel 3", "veu 3"],
  desc: `Deixa cair sobre o alvo um fino véu rosado e laranja que aos poucos se torna semitransparente e envolve uma área 2x2, tornando os aliados Invisíveis e concedendo 3xVéu.
  - Objetos soltos, não pertencentes aos alvos, que se deseje ocultar pelo véu devem ser declarados no momento da conjuração.`
});
// ---- Ruína
S("B", "ruina", "Veneno Escarlate", {
  f: "Pelo licor púrpura, que o tormento escarlate se insinue e consuma!!", c: 3, al: 4, cj: "Rápida", d: 12, n: "Aprendiz", sum: "Sangramento", ef: ["sangramento 1 corpo"],
  desc: `Você recolhe um pouco do seu próprio sangue e o transforma em uma substância licorosa, usando-a para amaldiçoar um alvo com uma forte hemorragia, aplicando Sangramento caso ele falhe em um teste de Corpo.`
});
S("B", "ruina", "Anel Devorador", {
  f: "Sofra, rodeado de fagulhas vorazes que tudo consomem...", c: 3, al: 4, cj: "Rápida", d: 10, n: "Novato", el: "calor", sum: "Roda de chamas de 3: Inferno no chão",
  desc: `Magia favorita de Pepper Paprika Peppermint. Efeito de Terreno. Cria uma roda de chamas em um espaço a até 4 espaços de você; o fogo se espalha atingindo o espaço à direita e à esquerda do espaço alvejado, aplicando Inferno ao chão (quem estiver ou entrar ali recebe 2xQueimadura).`
});
S("B", "ruina", "Feitiço de Circe", {
  f: "Que a fúria terrena em investida bruta tudo desfaça!", c: 10, al: 0, cj: "Rápida", d: 15, n: "Experiente", sum: "Vira javali: empurra os adjacentes 1",
  desc: `Transforma-se temporariamente em um javali raivoso que corre por sua vida, empurrando alvos adjacentes 1 espaço para longe de si caso falhem em um teste de Corpo.`
});

// ---------------------------------------------------------------------------------------------------- Merge
const LEVELS_E = {
  "Pequena Chama": "Novato", "Brilho Focado": "Novato", "Lufada de Ar": "Novato", "Centelha Elétrica": "Novato", "Moldar Terra": "Novato",
  "Toque Sísmico": "Novato", "Criar Água": "Novato", "Rajada de Bolhas": "Novato", "Comunhão Espiritual": "Novato", "Dama da Noite": "Novato",
  "Sutura Espiã": "Novato", "Embolsar": "Novato", "Apagar": "Aprendiz", "Fio Herege": "Novato", "Primeiros Socorros": "Novato",
  "Remédio": "Novato", "Barreira Mágica": "Novato", "Dardo Arcano": "Novato", "Ar Estagnado": "Novato"
};
const current = JSON.parse(fs.readFileSync(FILE, "utf8")).filter(m => m.ranque === "E" && LEVELS_E[m.name]);
for (const m of current) {
  m.nivel ||= LEVELS_E[m.name];
  m.efeitos ??= [];
  if (m.name === "Dardo Arcano") m.alcance = "4";
  if (m.name === "Moldar Terra") m.rolagens = rol(["Dano = 1d6+Pot", "Durabilidade do Objeto = Pot+8"]);
  if (m.name === "Centelha Elétrica") m.elemento = "eletrico";
}
const names = new Set(current.map(m => m.name));
const all = [...current, ...spells.filter(s => !names.has(s.name))];
fs.writeFileSync(FILE, JSON.stringify(all, null, 1));
console.log(`${all.length} magias (${spells.length} novas) → ${path.relative(ROOT, FILE)}`);
