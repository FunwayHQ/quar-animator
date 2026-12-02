/**
 * New layers (T6.11, D12): with nothing selected, Properties shows the fill
 * and the stroke the next shapes, paths, brush strokes and text are drawn
 * with. Until one is chosen it's "auto": shapes are filled blue, and strokes
 * and text are black or near white, whichever shows against what's behind
 * them. The choice is kept from one project to the next, as a tool's is.
 */

import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Eye, EyeOff, RotateCcw } from 'lucide-react';
import { colorToHex, hexToColor } from '@quar/core';
import type { Color, Fill, Stroke } from '@quar/types';
import { useEditorStore } from '../../stores/editorStore';
import { ColorPicker } from '../common/ColorPicker';
import { inkAgainst } from '../canvas/backdrop';
import styles from './PropertiesPanel.module.css';

type Which = 'fill' | 'stroke';

/** A stroke width typed in: a number from 0 to 100, else nothing. */
function strokeWidth(text: string): number | null {
  const width = Number(text.trim().replace(',', '.'));
  return Number.isFinite(width) && width >= 0 && width <= 100 ? width : null;
}

export function NewLayersSection() {
  const fill = useEditorStore((s) => s.defaultFill);
  const stroke = useEditorStore((s) => s.defaultStroke);
  const fillChosen = useEditorStore((s) => s.defaultFillChosen);
  const strokeChosen = useEditorStore((s) => s.defaultStrokeChosen);
  const background = useEditorStore((s) => s.documentBackground);
  const setDefaultFill = useEditorStore((s) => s.setDefaultFill);
  const setDefaultStroke = useEditorStore((s) => s.setDefaultStroke);
  const resetDefaultPaint = useEditorStore((s) => s.resetDefaultPaint);

  const fillSwatch = useRef<HTMLDivElement>(null);
  const strokeSwatch = useRef<HTMLDivElement>(null);
  const [picker, setPicker] = useState<{ which: Which; x: number; y: number } | null>(null);
  const [widthText, setWidthText] = useState<string | null>(null);

  const fillColor: Color = fill.color ?? { r: 100, g: 149, b: 237, a: 1 };
  // While it's auto, the stroke shows as it would on the canvas's own background
  const strokeColor: Color = strokeChosen
    ? (stroke.color ?? inkAgainst(background))
    : inkAgainst(background);
  // What's still black or white against what's behind
  const autoParts =
    !fillChosen && !strokeChosen
      ? 'strokes and text are'
      : !strokeChosen
        ? 'strokes are'
        : !fillChosen
          ? 'text is'
          : null;
  const fillHex = colorToHex(fillColor);
  const strokeHex = colorToHex(strokeColor);

  const chooseFill = (change: Partial<Fill>) =>
    setDefaultFill({ ...fill, type: 'solid', gradient: undefined, ...change });
  const chooseStroke = (change: Partial<Stroke>) =>
    setDefaultStroke({ ...stroke, color: strokeColor, ...change });

  const openPicker = (which: Which) => {
    const rect = (which === 'fill' ? fillSwatch : strokeSwatch).current?.getBoundingClientRect();
    if (rect) setPicker({ which, x: rect.left, y: rect.bottom + 4 });
  };
  const swatchKeys = (which: Which) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openPicker(which);
    }
  };

  return (
    <div className={styles.section} data-testid="new-layers-section">
      <div className={styles.sectionHeader}>
        <span className={styles.sectionTitle}>New layers</span>
        {(fillChosen || strokeChosen) && (
          <button
            type="button"
            className={styles.newLayersReset}
            onClick={resetDefaultPaint}
            title="Back to the default fill, and strokes and text that show against what's behind"
            data-testid="new-layers-reset"
          >
            <RotateCcw size={10} />
            Reset
          </button>
        )}
      </div>

      <div className={styles.sectionContent}>
        <div className={styles.propertyRow}>
          <span className={styles.propertyLabel}>Fill</span>
          <div className={styles.fillStrokeRow}>
            <button
              type="button"
              className={styles.visibilityToggle}
              onClick={() => chooseFill({ visible: !fill.visible })}
              aria-label={fill.visible ? 'New layers: no fill' : 'New layers: fill'}
              title={fill.visible ? 'Draw new layers without a fill' : 'Draw new layers filled'}
              data-testid="new-layers-fill-visibility"
            >
              {fill.visible ? <Eye size={12} /> : <EyeOff size={12} />}
            </button>
            <div
              ref={fillSwatch}
              className={styles.colorSwatch}
              style={{ '--swatch-color': fillHex } as CSSProperties}
              role="button"
              tabIndex={0}
              aria-label={`New layers' fill color: ${fillHex}`}
              onClick={() => openPicker('fill')}
              onKeyDown={swatchKeys('fill')}
              data-testid="new-layers-fill-swatch"
            />
            <input
              type="text"
              className={styles.input}
              value={fillHex}
              aria-label="New layers' fill color"
              data-testid="new-layers-fill-input"
              onChange={(e) => {
                const color = hexToColor(e.target.value);
                if (color) chooseFill({ color });
              }}
            />
          </div>
        </div>

        <div className={styles.propertyRow}>
          <span className={styles.propertyLabel}>Stroke</span>
          <div className={styles.fillStrokeRow}>
            <button
              type="button"
              className={styles.visibilityToggle}
              onClick={() => chooseStroke({ visible: !stroke.visible })}
              aria-label={stroke.visible ? 'New layers: no stroke' : 'New layers: stroke'}
              title={
                stroke.visible ? 'Draw new layers without a stroke' : 'Draw new layers stroked'
              }
              data-testid="new-layers-stroke-visibility"
            >
              {stroke.visible ? <Eye size={12} /> : <EyeOff size={12} />}
            </button>
            <div
              ref={strokeSwatch}
              className={styles.colorSwatch}
              style={{ '--swatch-color': strokeHex } as CSSProperties}
              role="button"
              tabIndex={0}
              aria-label={`New layers' stroke color: ${strokeChosen ? strokeHex : 'auto'}`}
              onClick={() => openPicker('stroke')}
              onKeyDown={swatchKeys('stroke')}
              data-testid="new-layers-stroke-swatch"
            />
            <input
              type="text"
              className={styles.input}
              value={strokeChosen ? strokeHex : ''}
              placeholder="Auto"
              aria-label="New layers' stroke color"
              data-testid="new-layers-stroke-input"
              onChange={(e) => {
                const color = hexToColor(e.target.value);
                if (color) chooseStroke({ color });
              }}
            />
            <input
              type="text"
              inputMode="decimal"
              className={styles.opacityInput}
              value={widthText ?? String(stroke.width)}
              aria-label="New layers' stroke width"
              title="Stroke width"
              data-testid="new-layers-stroke-width"
              onFocus={() => setWidthText(String(stroke.width))}
              onChange={(e) => {
                setWidthText(e.target.value);
                const width = strokeWidth(e.target.value);
                if (width !== null && width !== stroke.width) chooseStroke({ width });
              }}
              onBlur={() => setWidthText(null)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
          </div>
        </div>

        {autoParts && (
          <p className={styles.newLayersHint} data-testid="new-layers-hint">
            Until you choose, {autoParts} black or white, whichever shows against what&rsquo;s
            behind.
          </p>
        )}
      </div>

      {picker && (
        <ColorPicker
          color={picker.which === 'fill' ? fillColor : strokeColor}
          onChange={(color) =>
            picker.which === 'fill' ? chooseFill({ color }) : chooseStroke({ color })
          }
          anchorX={picker.x}
          anchorY={picker.y}
          onClose={() => setPicker(null)}
          showAlpha
        />
      )}
    </div>
  );
}
