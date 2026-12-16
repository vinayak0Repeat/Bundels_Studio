import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { summarizeBundleComponents, type BundleComponentData } from "./bundle-summary";

interface ProductResult {
  id: string;
  title: string;
  bundleComponents: { nodes: BundleComponentData[] };
}

export default function ProductDetailsConfigurationExtension() {
  render(<BundledProductsCard />, document.body);
}

function BundledProductsCard() {
  const [product, setProduct] = useState<ProductResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const productId = shopify.data?.selected?.[0]?.id;

  useEffect(() => {
    let active = true;
    setProduct(null);
    setError(null);
    if (!productId) {
      setError("Select a product to view its bundle components.");
      return () => { active = false; };
    }
    shopify.query<{ product?: ProductResult | null }>(
      `#graphql
        query BundleStudioProductConfiguration($id: ID!) {
          product(id: $id) {
            id
            title
            bundleComponents(first: 100) {
              nodes {
                id
                quantity
                quantityOption { name values { name quantity } }
                componentProduct {
                  id title
                  featuredMedia { preview { image { url } } }
                }
                componentVariantsCount { count }
                optionSelections {
                  componentOption { name }
                  parentOption { name }
                  values { value selectionStatus }
                }
              }
            }
          }
        }`,
      { variables: { id: productId } },
    ).then((result) => {
      if (!active) return;
      if (result.errors?.length) throw new Error(result.errors.map((item) => item.message).join("; "));
      if (!result.data?.product) throw new Error("This product is not a bundle.");
      setProduct(result.data.product as ProductResult);
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : "Bundle details could not be loaded.");
    });
    return () => { active = false; };
  }, [productId]);

  return (
    <s-admin-block heading="Bundled products">
      {error ? <s-text>{error}</s-text> : !product ? <s-spinner /> : product.bundleComponents.nodes.length === 0 ? (
        <s-text>This bundle has no component products.</s-text>
      ) : (
        <s-stack direction="block" gap="base">
          {summarizeBundleComponents(product.bundleComponents.nodes).map((component) => (
            <s-stack key={component.key} direction="inline" gap="base" alignItems="center">
              {component.imageUrl ? <s-image src={component.imageUrl} alt="" /> : null}
              <s-stack direction="block" gap="small">
                <s-text type="strong">{component.title}</s-text>
                <s-text>{component.quantityText}</s-text>
                {component.optionTexts.map((option) => <s-text key={option}>{option}</s-text>)}
                {component.variantText ? <s-text>{component.variantText}</s-text> : null}
              </s-stack>
            </s-stack>
          ))}
        </s-stack>
      )}
    </s-admin-block>
  );
}
