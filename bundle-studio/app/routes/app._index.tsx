import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);

  const response = await admin.graphql(
    `#graphql
    query BundlesFeature {
      shop {
        features {
          bundles {
            eligibleForBundles
            ineligibilityReason
            sellsBundles
          }
        }
      }
    }`,
  );
  const responseJson = await response.json();

  return {
    bundlesFeature: responseJson.data!.shop!.features!.bundles!,
  };
};

export default function Index() {
  const { bundlesFeature } = useLoaderData<typeof loader>();

  return (
    <s-page heading="Bundle Studio">
      <s-section heading="Store bundles eligibility">
        <s-unordered-list>
          <s-list-item>
            Eligible for bundles:{" "}
            <s-text tone={bundlesFeature.eligibleForBundles ? "success" : "critical"}>
              {String(bundlesFeature.eligibleForBundles)}
            </s-text>
          </s-list-item>
          <s-list-item>Sells bundles: {String(bundlesFeature.sellsBundles)}</s-list-item>
          {bundlesFeature.ineligibilityReason && (
            <s-list-item>
              Ineligibility reason: {bundlesFeature.ineligibilityReason}
            </s-list-item>
          )}
        </s-unordered-list>
        <s-paragraph>
          This page verifies the store&apos;s access to the Shopify bundles platform.
          The bundle management UI is built in the next phases.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}
