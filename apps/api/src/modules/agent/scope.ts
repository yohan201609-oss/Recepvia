// Reglas de alcance deterministas: se aplican antes de llamar a la IA (más seguro y más barato).

const URGENT = [
  /sangr/, // sangrado, sangrando, sangra
  /hemorrag/,
  /dolor (muy )?(fuerte|intenso|insoportable|horrible)/,
  /mucho dolor/,
  /emergencia/,
  /urgencia/,
  /no puedo respirar/,
  /me cuesta respirar/,
  /desmay/,
  /hinchad[oa] .*(cara|cuello|ojo)|(cara|cuello|ojo) .*hinchad/,
  /fiebre alta/,
  /accidente/,
  /convulsi/,
  /infarto|dolor (en el|de) pecho/,
];

/** Minúsculas, sin tildes ni signos, espacios simples. */
export const fold = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();

/** ¿El mensaje sugiere una urgencia médica? No se interpreta ni se guarda nada: solo decide derivar. */
export const isUrgent = (text: string) => {
  const t = fold(text);
  return URGENT.some((r) => r.test(t));
};

export const outOfScopeReply = (clinicName: string) =>
  `Solo puedo ayudarte con citas e información de ${clinicName}. ¿Quieres que te comunique con alguien del equipo?`;

export const urgentReply = (clinicName: string, phone?: string) =>
  'Lo que describes puede necesitar atención inmediata. Si es una emergencia, acude a la emergencia más cercana o llama al 911' +
  (phone ? ` o a ${clinicName} al ${phone}` : ` o llama a ${clinicName}`) +
  '. Ya avisé a nuestro equipo para que te contacte.';
