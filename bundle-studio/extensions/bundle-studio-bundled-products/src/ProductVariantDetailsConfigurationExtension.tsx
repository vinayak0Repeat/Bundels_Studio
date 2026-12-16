import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { resolveVariantComponents, type VariantComponentData } from "./bundle-summary";

interface VariantResult {
  title: string;
  productVariantComponents: { nodes: VariantComponentData[] };
}

export default function ProductVariantDetailsConfigurationExtension() {
  render(<BundledProductsCard />, document.body);
}

function BundledProductsCard() {
  const [variant, setVariant] = useState<VariantResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const variantId = shopify.data?.selected?.[0]?.id;

  useEffect(() => {
    let active = true;
    setVariant(null);
    setError(null);
    if (!variantId) {
      setError("Select a variant to view its bundle components.");
      return () => { active = false; };
    }
    shopify.query<{ productVariant?: VariantResult | null }>(
      `#graphql
        query BundleStudioVariantConfiguration($id: ID!) {
          productVariant(id: $id) {
            id
            title
            productVariantComponents(first: 100) {
              nodes {
                quantity
                productVariant {
                  id title selectedOptions { name value }
                  product {
                    title
                    featuredMedia { preview { image { url } } }
                  }
                }
              }
            }
          }
        }`,
      { variables: { id: variantId } },
    ).then((result) => {
      if (!active) return;
      if (result.errors?.length) throw new Error(result.errors.map((item) => item.message).join("; "));
      if (!result.data?.productVariant) throw new Error("This variant is not part of a bundle.");
      setVariant(result.data.productVariant as VariantResult);
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : "Bundle details could not be loaded.");
    });
    return () => { active = false; };
  }, [variantId]);

  return (
    <s-admin-block heading="Bundled products">
      {error ? <s-text>{error}</s-text> : !variant ? <s-spinner /> : variant.productVariantComponents.nodes.length === 0 ? (
        <s-text>This variant is not part of a bundle.</s-text>
      ) : (
        <s-stack direction="block" gap="base">
          {resolveVariantComponents(variant.productVariantComponents.nodes).map((component) => (
            <s-stack key={component.key} direction="inline" gap="base" alignItems="center">
              {component.imageUrl ? <s-image src={component.imageUrl} alt="" /> : null}
              <s-stack direction="block" gap="small">
                <s-text type="strong">{component.title}</s-text>
                <s-text>{component.variantTitle}</s-text>
                {component.optionText ? <s-text>{component.optionText}</s-text> : null}
                <s-text>Quantity: {component.quantity}</s-text>
              </s-stack>
            </s-stack>
          ))}
        </s-stack>
      )}
    </s-admin-block>
  );
}
