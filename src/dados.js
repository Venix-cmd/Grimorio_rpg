import { randomInt } from 'node:crypto';

/**
 * Rola dados no servidor com CSPRNG (RNF05).
 * Aceita expressões como "d20", "2d6+3", "1d8-1".
 * Retorna null se a expressão for inválida.
 */
export function rolar(expressao) {
  const m = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(String(expressao).replace(/\s/g, ''));
  if (!m) return null;
  const quantidade = Number(m[1] || 1);
  const lados = Number(m[2]);
  const modificador = Number(m[3] || 0);
  if (quantidade < 1 || quantidade > 50 || lados < 2 || lados > 1000) return null;
  const resultados = Array.from({ length: quantidade }, () => randomInt(1, lados + 1));
  const total = resultados.reduce((a, b) => a + b, 0) + modificador;
  let natural = null;
  if (quantidade === 1 && lados === 20) natural = resultados[0] === 20 ? 'critico' : resultados[0] === 1 ? 'falha' : null;
  return { expressao: `${quantidade}d${lados}${modificador > 0 ? '+' + modificador : modificador < 0 ? modificador : ''}`, resultados, modificador, total, natural };
}
