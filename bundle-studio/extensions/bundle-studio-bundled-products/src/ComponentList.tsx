import { useState } from "preact/hooks";

const COMPONENTS_PER_PAGE = 5;

export interface ComponentListItem {
  key: string;
  title: string;
  imageUrl: string | null;
  detailText: string;
  optionTexts?: string[];
}

export function ComponentList({ components }: { components: ComponentListItem[] }) {
  const [page, setPage] = useState(0);
  const pageCount = Math.ceil(components.length / COMPONENTS_PER_PAGE);
  const startIndex = page * COMPONENTS_PER_PAGE;
  const visibleComponents = components.slice(startIndex, startIndex + COMPONENTS_PER_PAGE);

  return (
    <s-stack direction="block" gap="small">
      <s-box borderWidth="base" borderColor="base" borderRadius="base" padding="none">
        <s-stack direction="block" gap="none">
          {visibleComponents.map((component, index) => (
            <s-stack key={component.key} direction="block" gap="none">
              <s-box padding="small">
                <s-stack direction="inline" gap="base" alignItems="center">
                  <s-thumbnail
                    size="base"
                    alt={component.imageUrl ? `${component.title} image` : "No image available"}
                    {...(component.imageUrl ? { src: component.imageUrl } : {})}
                  />
                  <s-stack direction="block" gap="small">
                    <s-text>{component.title}</s-text>
                    <s-text color="subdued">{component.detailText}</s-text>
                    {component.optionTexts?.map((option) => (
                      <s-text key={option} color="subdued">{option}</s-text>
                    ))}
                  </s-stack>
                </s-stack>
              </s-box>
              {index < visibleComponents.length - 1 ? <s-divider /> : null}
            </s-stack>
          ))}
        </s-stack>
      </s-box>
      {pageCount > 1 ? (
        <s-stack direction="inline" gap="small" alignItems="center">
          {page > 0 ? (
            <s-button onClick={() => setPage(page - 1)}>Show previous</s-button>
          ) : null}
          <s-text color="subdued">
            Showing {startIndex + 1}–{Math.min(startIndex + COMPONENTS_PER_PAGE, components.length)} of {components.length}
          </s-text>
          {page < pageCount - 1 ? (
            <s-button onClick={() => setPage(page + 1)}>Show more</s-button>
          ) : null}
        </s-stack>
      ) : null}
    </s-stack>
  );
}
