// BCRA, Sistema Nacional de Pagos – Servicios de Pago, secciones 1.1 y 2.3.
const weights = [3, 1, 7, 9];

function blockIsValid(digits, start, checkDigit) {
  let total = 0;
  for (let index = checkDigit - 1; index >= start; index--) {
    const weight = weights[(checkDigit - 1 - index) % weights.length];
    total += Number(digits[index]) * weight;
  }
  return (total + Number(digits[checkDigit])) % 10 === 0;
}

/** @param {unknown} value */
export function validateThirdPartyCbu(value) {
  const cbu = typeof value === 'string' && value.length <= 64 ? value.replace(/[\s-]/g, '') : '';
  if (value == null || (typeof value === 'string' && !value.trim()))
    return { cbu: '', error: 'Ingresá el CBU o CVU del tercero. El alias es opcional.' };
  if (!/^\d{22}$/.test(cbu))
    return { cbu: '', error: 'El CBU o CVU debe tener 22 números.' };
  if (/^0+$/.test(cbu) || !blockIsValid(cbu, 0, 7) || !blockIsValid(cbu, 8, 21))
    return { cbu: '', error: 'El CBU o CVU no es válido. Copialo de la cuenta del tercero y volvé a intentar.' };
  return { cbu, error: '' };
}
