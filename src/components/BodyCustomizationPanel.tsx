import { useState, useEffect } from "react";

type Props = {
  bodyTypeValue: number;
  bodySizeValue: number;
  onBodyTypeChange: (value: number) => void;
  onBodySizeChange: (value: number) => void;
  onReset: () => void;
  isOpen: boolean;
  onToggle: () => void;
};

export default function BodyCustomizationPanel({
  bodyTypeValue,
  bodySizeValue,
  onBodyTypeChange,
  onBodySizeChange,
  onReset,
  isOpen,
  onToggle,
}: Props) {
  const [showContent, setShowContent] = useState(isOpen);

  useEffect(() => {
    setShowContent(isOpen);
  }, [isOpen]);

  return (
    <div className="body-panel" role="region" aria-label="Body customization">
      <button
        className="body-panel-toggle"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-label={isOpen ? "Collapse body customization" : "Expand body customization"}
      >
        <span aria-hidden="true">⚙</span>
        <span>Body</span>
      </button>
      <div className={`body-panel-content ${showContent ? "open" : ""}`} hidden={!showContent}>
        <div className="body-panel-header">
          <h3>Customize Mannequin</h3>
        </div>
        <div className="body-panel-body">
          <div className="slider-group">
            <label htmlFor="body-type-slider" className="slider-label">
              <span>Body Type</span>
              <span className="slider-value">
                {bodyTypeValue <= 25 ? "Slender/Petite" : bodyTypeValue <= 75 ? "Standard" : "Broad/Curvy"}
                <span className="slider-percent">({bodyTypeValue}%)</span>
              </span>
            </label>
            <input
              id="body-type-slider"
              type="range"
              min="0"
              max="100"
              step="1"
              value={bodyTypeValue}
              onChange={(event) => onBodyTypeChange(Number(event.target.value))}
              className="slider"
              aria-label="Body type: slender to broad"
            />
          </div>
          <div className="slider-group">
            <label htmlFor="body-size-slider" className="slider-label">
              <span>Body Size</span>
              <span className="slider-value">
                {bodySizeValue <= 90 ? "Short" : bodySizeValue <= 110 ? "Average" : "Tall"}
                <span className="slider-percent">({bodySizeValue}%)</span>
              </span>
            </label>
            <input
              id="body-size-slider"
              type="range"
              min="80"
              max="115"
              step="1"
              value={bodySizeValue}
              onChange={(event) => onBodySizeChange(Number(event.target.value))}
              className="slider"
              aria-label="Body size: short to tall"
            />
          </div>
          <button className="reset-btn" onClick={onReset} type="button">
            Reset Proportions
          </button>
        </div>
      </div>
    </div>
  );
}