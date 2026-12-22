import PropTypes from "prop-types";
import { Badge, Button } from "@/shared/components/ui";
import CapacityBadges from "@/shared/components/CapacityBadges";

export default function ModelRow({ model, fullModel, alias, copied, onCopy, testStatus, isCustom, isFree, onDeleteAlias, onTest, isTesting, onDisable, caps, thinkingSuffix }) {
  const displayModel = thinkingSuffix ? `${fullModel}(${thinkingSuffix})` : fullModel;
  const tone = testStatus === "ok" ? "text-highlight" : testStatus === "error" ? "text-danger" : "text-icon";
  const borderTone = testStatus === "ok" ? "border-highlight-border" : testStatus === "error" ? "border-danger/30" : "border-w-10";

  return (
    <div className={`group min-w-0 w-full max-w-full border px-2.5 py-2 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-2 ${borderTone}`}>
      <div className="flex min-w-0 items-start gap-2 sm:items-center">
        <span className={`material-symbols-outlined mt-0.5 shrink-0 text-[16px] sm:mt-0 ${tone}`}>
          {testStatus === "ok" ? "check_circle" : testStatus === "error" ? "cancel" : "smart_toy"}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <code className="w-fit max-w-full break-all font-mono text-[12px] text-w-70 sm:truncate" title={displayModel}>{displayModel}</code>
          <span className="flex min-w-0 items-center gap-1">
            {model.name && <span className="break-all text-[11px] text-muted sm:truncate">{model.name}</span>}
            <CapacityBadges caps={caps} colorOverride="text-muted" size={12} />
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {isFree && (
            <Badge variant="highlight" size="sm">
              Free
            </Badge>
          )}
          {onTest && (
            <Button
              size="xs"
              variant="ghost"
              icon="science"
              loading={isTesting}
              onClick={onTest}
              disabled={isTesting}
              title={isTesting ? "Testing..." : "Test"}
              aria-label={isTesting ? "Testing model" : "Test model"}
              className={isTesting ? "opacity-100" : "opacity-100 sm:opacity-0 sm:group-hover:opacity-100"}
            />
          )}
          <Button
            size="xs"
            variant="ghost"
            icon={copied === `model-${model.id}` ? "check" : "content_copy"}
            onClick={() => onCopy(displayModel, `model-${model.id}`)}
            title={copied === `model-${model.id}` ? "Copied" : "Copy"}
            aria-label="Copy model ID"
          />
          {isCustom ? (
            <Button
              size="xs"
              variant="danger"
              icon="close"
              onClick={onDeleteAlias}
              title="Remove custom model"
              aria-label="Remove custom model"
              className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
            />
          ) : onDisable ? (
            <Button
              size="xs"
              variant="danger"
              icon="close"
              onClick={onDisable}
              title="Disable this model"
              aria-label="Disable this model"
              className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

ModelRow.propTypes = {
  model: PropTypes.shape({
    id: PropTypes.string.isRequired,
  }).isRequired,
  fullModel: PropTypes.string.isRequired,
  alias: PropTypes.string,
  copied: PropTypes.string,
  onCopy: PropTypes.func.isRequired,
  testStatus: PropTypes.oneOf(["ok", "error"]),
  isCustom: PropTypes.bool,
  isFree: PropTypes.bool,
  onDeleteAlias: PropTypes.func,
  onTest: PropTypes.func,
  isTesting: PropTypes.bool,
  onDisable: PropTypes.func,
  caps: PropTypes.object,
  thinkingSuffix: PropTypes.string,
};
