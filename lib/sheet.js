// Заказной лист (производство мягкой мебели): дополнительные поля заказа, разделы 1–10 бумажного бланка.
// Список полей тот же, что в public/sheet.js; здесь — только типы и допустимые значения.
import { str, photos } from './util.js';

const YES_NO = ['yes', 'no'];
export const SHEET_FIELDS = {
  // 1. общая информация (название, клиент, телефон, адрес, срок, количество, фото — обычные поля заказа)
  orderDate: 'date', contactPerson: 'text', manager: 'text',
  payMethod: ['one', ['prepay', 'full', 'installment']],
  purpose: ['multi', ['home', 'office', 'project', 'other']],
  productType: ['multi', ['sofa', 'armchair', 'chair', 'pouf', 'other']],
  // 2. размеры, мм
  width: 'num', depth: 'num', height: 'num', seatHeight: 'num', seatDepth: 'num', backHeight: 'num', armHeight: 'num',
  otherSize: 'text', sizeNote: 'area',
  // 3. каркас
  frameMaterial: ['multi', ['plywood', 'ldsp', 'beam', 'other']], frameMaterialOther: 'text',
  frameFile: 'text', frameFiles: 'photos', frameVersion: 'text', frameFeatures: 'area',
  // 4. поролон и наполнение
  seatBrand: 'text', seatThick: 'num', backBrand: 'text', backThick: 'num', armBrand: 'text', armThick: 'num',
  pillows: ['multi', ['ppu', 'hollow', 'other']], pillowsOther: 'text', foamExtra: 'area',
  // 5. ткань (цвета — обычное поле заказа colors)
  fabSupplier: 'text', fabCollection: 'text', fabArticle: 'text', fabRate: 'num',
  fabPattern: ['one', YES_NO], fabPhotos: 'photos',
  // 6. швейный цех
  seam: 'text', thread: 'text', piping: ['one', YES_NO], zipper: ['one', YES_NO], sewFeatures: 'area',
  // 7. обивочный цех
  uphMethod: 'text', uphDecor: 'text', uphSpecial: 'area',
  // 8. фурнитура и комплектующие
  legsModel: 'text', legsColor: 'text', legsQty: 'num', mechanism: 'text', fasteners: 'text', fitExtra: 'text',
  // 10. отметки и подписи (ФИО)
  accepted: ['one', ['yes', 'rework']], acceptComment: 'area', shipDate: 'date',
  signManager: 'text', signDesigner: 'text', signChief: 'text', signQc: 'text',
};

const num = (v) => {
  const n = Number(String(v ?? '').replace(',', '.').replace(/\s/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.min(1e7, Math.round(n * 100) / 100) : '';
};
const date = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '';

export function cleanSheet(input) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {};
  for (const [k, type] of Object.entries(SHEET_FIELDS)) {
    const v = src[k];
    let c;
    if (type === 'text') c = str(v, 200);
    else if (type === 'area') c = str(v, 2000);
    else if (type === 'num') c = num(v);
    else if (type === 'date') c = date(v);
    else if (type === 'photos') c = photos(v);
    else if (type[0] === 'one') c = type[1].includes(v) ? v : '';
    else c = Array.isArray(v) ? type[1].filter(o => v.includes(o)) : [];
    if (Array.isArray(c) ? c.length : c !== '') out[k] = c;
  }
  return out;
}
