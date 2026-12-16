import { describe, expect, it, vi } from "vitest";
import type { AdminGraphQLClientLike } from "../app/services/bundle-domain";
import { publishBundle, unpublishBundle } from "../app/services/bundle-publishing.server";

function client(responses: unknown[]) {
  const graphql = vi.fn(async (_query: string, _options?: { variables?: Record<string, unknown> }) => {
    void _query;
    void _options;
    const body = responses.shift();
    return { json: async () => body };
  });
  return { admin: { graphql } as unknown as AdminGraphQLClientLike, graphql };
}

describe("bundle publishing", () => {
  it("sets ACTIVE before publishing and returns the resulting state", async () => {
    const { admin, graphql } = client([
      { data: { productUpdate: { product: { id: "p1", status: "ACTIVE" }, userErrors: [] } } },
      { data: { publishablePublish: { userErrors: [] } } },
      { data: { product: { id: "p1", status: "ACTIVE", publishedOnPublication: true } } },
    ]);

    await expect(publishBundle(admin, { productId: "p1", publicationId: "pub1" }))
      .resolves.toEqual({ status: "ACTIVE", published: true });
    expect(graphql).toHaveBeenCalledTimes(3);
    expect(graphql.mock.calls[0]?.[0]).toContain("productUpdate");
    expect(graphql.mock.calls[1]?.[0]).toContain("publishablePublish");
  });

  it("unpublishes before setting DRAFT", async () => {
    const { admin, graphql } = client([
      { data: { publishableUnpublish: { userErrors: [] } } },
      { data: { productUpdate: { product: { id: "p1", status: "DRAFT" }, userErrors: [] } } },
      { data: { product: { id: "p1", status: "DRAFT", publishedOnPublication: false } } },
    ]);

    await expect(unpublishBundle(admin, { productId: "p1", publicationId: "pub1" }))
      .resolves.toEqual({ status: "DRAFT", published: false });
    expect(graphql).toHaveBeenCalledTimes(3);
    expect(graphql.mock.calls[0]?.[0]).toContain("publishableUnpublish");
    expect(graphql.mock.calls[1]?.[0]).toContain("productUpdate");
  });

  it("preserves Shopify userErrors verbatim", async () => {
    const { admin } = client([
      { data: { productUpdate: { product: null, userErrors: [{ field: ["status"], message: "Status is invalid" }] } } },
    ]);
    await expect(publishBundle(admin, { productId: "p1", publicationId: "pub1" }))
      .rejects.toThrow("Status is invalid");
  });
});
