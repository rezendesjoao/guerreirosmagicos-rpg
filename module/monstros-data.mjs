/**
 * The creature types (user's request, 2026-12-07) and the trainings of animals — data and pure reading, no hooks (so
 * module/data.mjs can read the bonuses without a cycle). The rules are in module/monstros.mjs.
 *
 * What types a character has: the GM's marks (`flags.guerreirosmagicos.tipos`, set on the sheet or when the monster
 * is created) or, when the GM never marked any, what its sheet says — the words of its type ("Morto-Vivo", "Inseto",
 * "Goblinóide"…) and its heritage (the heirs Folkas are Entomoflora, the heirs Dracun Squama are Réptil, as the user
 * wrote). The attribute bonuses (Goblinóides, Daemon) count only when marked by the GM: the Bestiary's sheets came from
 * Roll20 with their numbers already final.
 */
const SYSTEM_ID = "guerreirosmagicos";
const plain = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export const CREATURE_TYPES = {
  mortovivo: {
    name: "Morto-Vivo", icon: "icons/magic/death/skull-energy-light-purple.webp",
    words: /morto-?vivo|vampir|zumbi|fantasma|esquelet|espectr|carnical|lich/,
    html: "<p>Um ser que, embora morto (sem funções biológicas), age como se estivesse vivo, movendo-se ou agindo com consciência. Inclui zumbis, vampiros e fantasmas.</p><ul><li>São imunes a Sangramento, Veneno, Anti-Cura, Sono, Espirro e Fedorento.</li><li>Não recuperam PEVs da mesma forma que outros seres: recebem dano toda vez que forem alvejados por magias de cura ou regeneração, ou por consumíveis que restauram PEVs. Mana ainda pode ser ganha e usada normalmente.</li><li>As únicas formas de um morto-vivo se recuperar são magias que canalizem energia negativa (normalmente descrito na magia; no sistema, as magias Proibidas) ou o descanso (de preferência num lugar frio, escuro e apertado).</li></ul>"
  },
  entomoflora: {
    name: "Entomoflora", icon: "icons/creatures/invertebrates/bee-simple-green.webp",
    words: /entomoflora|inseto|planta|fung|aracn|aranha|vespa|besouro|formiga|hada|fada|pixie/, heritage: /folkas/,
    html: "<p>Insetos e plantas, aracnídeos e fungos, e os herdeiros Folkas.</p><ul><li>Vulneráveis às técnicas que invocam as chamas: dano de Calor dobrado.</li><li>Recebem acúmulos de Queimadura e Geladura dobrados.</li><li>Imunes a eletricidade e terra (dano Elétrico e magias de Terra).</li><li>Regeneram vida a cada manutenção enquanto estiverem ligados ao chão (não voando nem no ar).</li></ul>"
  },
  reptil: {
    name: "Réptil", icon: "icons/creatures/reptiles/lizard-iguana-green.webp",
    words: /reptil|dracun|dragao|drag[aã]o|lagart|cobra|serpent|crocod|vorme|basilisc|wyrm/, heritage: /dracun/,
    html: "<p>Seres de sangue frio protegidos por duras e/ou flexíveis escamas protetoras. Lagartos, cobras, crocodilos e dragões, e os herdeiros Dracun Squama, são considerados desse tipo.</p>"
  },
  goblinoide: {
    name: "Goblinóides", icon: "icons/creatures/mammals/rodent-rat-green.webp",
    words: /goblin/, bonus: { forca: 1, precisao: 1, disciplina: -1 },
    html: "<p>Goblins e seus parentes.</p><ul><li>+1 Força</li><li>+1 Precisão</li><li>−1 Disciplina</li></ul>"
  },
  daemon: {
    name: "Daemon", icon: "icons/magic/unholy/silhouette-light-fire-blue.webp",
    words: /daemon|demonic|demonio/, bonus: { forca: 1, potencia: 1, mana: 1 },
    html: "<p>Seres das profundezas, como a forma preferida de Belialluin.</p><ul><li>+1 Força</li><li>+1 Potência</li><li>+1 Mana Máxima</li></ul>"
  },
  invocacao: {
    name: "Invocação", icon: "icons/magic/symbols/runes-triangle-magenta.webp",
    words: /invoca[cç][aã]o|invocad|mesalfo/,
    html: "<p>Criaturas que respondem ao chamado de um invocador. Só elas podem ser invocadas pela Maestria de Invocações.</p><ul><li>Cada ranque de Invocações permite invocar criaturas do tipo Invocação daquele ranque ou inferior: Invocações C invoca criaturas Invocação de ranque C, D, E…</li><li>O ranque da criatura é o da ficha (barra Ranque na aba Ficha).</li></ul>"
  },
  familiar: {
    name: "Familiar", icon: "icons/creatures/mammals/cat-hunched-glowing-red.webp",
    words: /familiar/,
    html: "<p>Animal ou criatura que acompanha um Guerreiro Mágico. A ficha de um Familiar mostra o <strong>Treinamento do animal</strong> na aba Ficha (Prospector, Guarda, Montaria…).</p>"
  },
  montaria: {
    name: "Montaria", icon: "icons/environment/creatures/horse-brown.webp",
    quote: "Quatro patas, duas vontades e uma estrada pela frente.",
    html: "<p><em>“Quatro patas, duas vontades e uma estrada pela frente.”</em></p><p>O animal foi treinado para transportar um cavaleiro com segurança. Aceita comandos de direção, ritmo e parada, além de tolerar os ruídos e as dificuldades comuns de uma jornada. Seu porte deve ser adequado ao peso do cavaleiro e de seu equipamento.</p><p>Serve apenas como montaria para jogadores; o token é sempre de tamanho Grande, no mínimo.</p><p><strong>Montar:</strong> clique no token da montaria (HUD) e escolha Montar. O cavaleiro recebe Montado e fica preso a ela: anda junto, e só se mexe ou vira dentro do espaço da montaria. Se a montaria for Voadora, o cavaleiro também fica Voador — e quem voa pode atacar outros Voadores. Desmontar, pelo mesmo botão.</p>"
  }
};

/** The trainings of a familiar or animal (shown on hover, in the discipline Animais of the Maestria tab). */
export const TRAININGS = {
  prospector: { name: "Prospector", quote: "A riqueza da terra não se revela aos olhos de qualquer um.", text: "O animal foi treinado para localizar depósitos minerais, gemas e pedras de valor. Conforme suas capacidades naturais, pode farejar certos materiais, detectar vibrações subterrâneas ou reconhecer formações rochosas promissoras." },
  forrageador: { name: "Forrageador", quote: "Entre raízes, folhas e frutos, sempre existe algo que vale a pena encontrar.", text: "O animal foi treinado para localizar recursos vegetais na natureza, como frutos comestíveis, ervas, sementes, raízes e plantas úteis. Durante uma exploração em ambientes naturais, pode ajudar o grupo a encontrar alimentos e ingredientes vegetais disponíveis na região." },
  rastreador: { name: "Rastreador", quote: "Onde os olhos veem apenas o chão, o faro encontra uma história.", text: "O animal consegue seguir rastros de criaturas ou pessoas que passaram por uma região. Com um odor de referência, também pode ajudar a encontrar um alvo específico, desde que existam vestígios que possa seguir." },
  provedor: { name: "Provedor", quote: "A fome ensina a procurar, mas o treinamento ensina a trazer.", text: "O animal sabe procurar, perseguir e capturar pequenas presas. Em regiões selvagens adequadas, pode realizar uma atividade de caça para conseguir alimento para si e para o grupo." },
  guarda: { name: "Guarda", quote: "Nem todo perigo precisa ser visto para ser percebido.", text: "O animal protege uma pessoa, um local ou um acampamento. Pode vigiar entradas, impedir a aproximação de intrusos e alertar seu responsável quando percebe uma ameaça." },
  mensageiro: { name: "Mensageiro", quote: "Palavras podem atravessar distâncias mesmo quando seus donos não podem.", text: "O animal consegue transportar pequenos bilhetes, objetos leves ou sinais até um destinatário conhecido. Pode percorrer rotas que conhece e retornar ao seu responsável, conforme sua espécie, treinamento e capacidade de orientação." },
  carga: { name: "Carga", quote: "O herói carrega a missão. O companheiro carrega o necessário para cumpri-la.", text: "O animal foi treinado para transportar provisões, ferramentas, materiais e outros equipamentos. Tolera viagens prolongadas com carga adequada ao seu porte e pode acompanhar o grupo por terrenos compatíveis com suas capacidades." },
  montaria: { name: "Montaria", quote: "Quatro patas, duas vontades e uma estrada pela frente.", text: "O animal foi treinado para transportar um cavaleiro com segurança. Aceita comandos de direção, ritmo e parada, além de tolerar os ruídos e as dificuldades comuns de uma jornada. Seu porte deve ser adequado ao peso do cavaleiro e de seu equipamento. O token de uma criatura com este treinamento é sempre Grande, no mínimo. Pelo HUD do token, o cavaleiro escolhe Montar: recebe Montado, anda com ela e só se mexe dentro do espaço dela; montaria Voadora deixa o cavaleiro Voador." }
};

const flagOf = (actor, key) => actor?.flags?.[SYSTEM_ID]?.[key];
/** Is it a creature of the Bestiary, a monster or a summon (not a player's warrior)? */
export const isBeast = actor => !!(flagOf(actor, "criatura") || flagOf(actor, "summon"));

/** The types the GM marked on the actor, or null when never marked. */
export const markedTypes = actor => (Array.isArray(flagOf(actor, "tipos")) ? flagOf(actor, "tipos").filter(k => CREATURE_TYPES[k]) : null);

/** What the sheet says (type words and heritage). */
export function detectedTypes(actor) {
  const out = new Set();
  const words = plain(actor?.system?.details?.tipo);
  const blood = (actor?.items ?? []).filter(i => ["heranca", "linhagem"].includes(i.type)).map(i => plain(`${i.name} ${i.system?.heranca ?? ""}`)).join(" ");
  for (const [k, t] of Object.entries(CREATURE_TYPES)) {
    if (t.words && words && t.words.test(words)) out.add(k);
    if (t.heritage && t.heritage.test(blood)) out.add(k);
  }
  // The passive Morto Vivo of a sheet makes it one
  if ((actor?.items ?? []).some(i => (i.type === "tecnica") && /^morto-? ?vivo$/.test(plain(i.name)))) out.add("mortovivo");
  return out;
}

/** The types of an actor (a Set of keys); a creature trained as Montaria is one. */
export function creatureTypes(actor) {
  const marked = markedTypes(actor);
  const out = marked ? new Set(marked) : detectedTypes(actor);
  if (isBeast(actor) && (flagOf(actor, "treinos") ?? []).includes("montaria")) out.add("montaria");
  return out;
}
/** A Familiar: the type marked or written, or the unit chosen when the creature was made. */
export const isFamiliar = actor => creatureTypes(actor).has("familiar") || (flagOf(actor, "unidade") === "familiar");
export const hasType = (actor, key) => creatureTypes(actor).has(key);

/** Instinto de Perigo (Busca): what an attack does more because of one's Type or Blood Heritage comes at half (2026-12-21). */
export const dangerSense = actor => (actor?.items ?? []).some(i => (i.type === "tecnica") && ((i.system?.chave === "busca.instinto-de-perigo") || (plain(i.name) === "instinto de perigo")));
/** The amount that lands on someone whose Type or Heritage turned `normal` into `strong`. */
export const easeExtra = (actor, normal, strong) => ((strong > normal) && dangerSense(actor)) ? normal + Math.floor((strong - normal) / 2) : strong;

/** The attribute and Mana bonuses of the types the GM marked. */
export function typeBonus(actor) {
  const total = {};
  for (const k of markedTypes(actor) ?? []) {
    for (const [attr, n] of Object.entries(CREATURE_TYPES[k].bonus ?? {})) total[attr] = (total[attr] ?? 0) + n;
  }
  return total;
}
