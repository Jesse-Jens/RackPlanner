import { colorName, listMaterials, MATERIAL_GROUPS, type Material } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { useMemo, useState } from 'react';
import { collator, speedText } from '../describe.ts';
import { formatLength, type Language, NAMES, nameOf, type Translate } from '../i18n.ts';
import { useStore, useTranslate } from '../store.ts';
import { Check } from '../ui.tsx';

function materialText(m: Material, t: Translate, language: Language): string {
  switch (m.group) {
    case 'racks':
      return `${m.heightU}U, ${m.widthMm} × ${m.outerDepthMm} mm`;
    case 'transceivers':
      return [
        nameOf(NAMES.transceiver, m.kind, language),
        m.connector.toUpperCase(),
        m.speedMbps && speedText(m.speedMbps),
      ]
        .filter(Boolean)
        .join(', ');
    case 'cables':
    case 'fixed':
      return [
        nameOf(NAMES.cableKind, m.kind, language),
        m.lengthMm === null ? t('lengthUnknown') : formatLength(m.lengthMm, language),
        colorName(m.color, language),
      ].join(', ');
    default:
      return `${m.vendor} ${m.model}`.trim();
  }
}

/** Everything the drawing is built with; for a design also what is new and what is left over. */
export function Materials({ dossier, current }: { dossier: Dossier; current: Dossier | null }) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const lines = useMemo(() => listMaterials(dossier, current), [dossier, current]);
  const [everything, setEverything] = useState(false);
  const shown = current && !everything ? lines.filter((l) => l.needed > 0 || l.freed > 0) : lines;
  const cell = (n: number) => (n === 0 ? '–' : n);
  return (
    <div className="checks-page">
      <p className="hint">{t(current ? 'materialsDesignHint' : 'materialsHint')}</p>
      {current && <Check label={t('materialsAll')} checked={everything} onChange={setEverything} />}
      {shown.length === 0 && <p>{t(lines.length === 0 ? 'materialsNone' : 'materialsSame')}</p>}
      {MATERIAL_GROUPS.map((group) => {
        const own = shown
          .filter((l) => l.material.group === group)
          .map((l) => ({ ...l, text: materialText(l.material, t, language) }))
          .toSorted((a, b) => collator.compare(a.text, b.text));
        if (own.length === 0) return null;
        return (
          <section key={group} aria-labelledby={`material-${group}`}>
            <h3 id={`material-${group}`}>{nameOf(NAMES.material, group, language)}</h3>
            <div className="table-box">
              <table className="list materials">
                <thead>
                  <tr>
                    <th scope="col">{t('description')}</th>
                    {current && <th scope="col">{t('extraNeeded')}</th>}
                    {current && <th scope="col">{t('leftOver')}</th>}
                    <th scope="col">{t(current ? 'totalInDesign' : 'totalCount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {own.map(({ key, material, text, needed, freed, total }) => (
                    <tr key={key}>
                      <td>
                        {'color' in material && (
                          <span className="swatch" style={{ background: material.color }} />
                        )}
                        {text}
                        {'partNumber' in material && material.partNumber && (
                          <small>{material.partNumber}</small>
                        )}
                      </td>
                      {current && <td className={needed > 0 ? 'strong' : undefined}>{cell(needed)}</td>}
                      {current && <td>{cell(freed)}</td>}
                      <td>{cell(total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </div>
  );
}
