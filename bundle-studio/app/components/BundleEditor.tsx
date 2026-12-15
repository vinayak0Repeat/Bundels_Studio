import { useEffect, useMemo, useRef, useState } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";
import { Link, useBlocker, useFetcher, useNavigate } from "react-router";
import type {
  BundleDraftComponent,
  BundleDraftPreview,
} from "../services/bundle-form.shared";
import {
  previewBundleDraft,
  toBundleComponentInputs,
} from "../services/bundle-form.shared";
import { LIMITS } from "../services/bundle-validation";
import type { ShopifyUserError } from "../services/bundle-domain";
import styles from "./bundle-editor.module.css";

export interface BundleEditorActionData {
  ok: boolean;
  productId?: string;
  message?: string;
  issues?: { field: string; message: string }[];
  userErrors?: ShopifyUserError[];
  redirectUrl?: string;
}

interface Props {
  mode: "create" | "edit";
  initialTitle: string;
  initialComponents: BundleDraftComponent[];
  productAdminUrl?: string;
  componentEditingDisabled?: boolean;
  eligible: boolean;
  ineligibilityReason: string | null;
}

interface PickerProduct {
  id: string;
  title: string;
  images: { originalSrc: string }[];
  options: { id: string; name: string; values: string[] }[];
}

function fieldValue(event: Event): string {
  return (event.currentTarget as unknown as { value: string }).value;
}

function snapshot(title: string, components: BundleDraftComponent[]) {
  return JSON.stringify({ title, components });
}

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}

function selectedOptionText(component: BundleDraftComponent) {
  return component.options
    .filter((option) => !(option.name === "Title" && option.optionValues.length === 1))
    .map((option) => {
      const selection = component.optionSelections?.find(
        (item) => item.componentOptionId === option.id,
      );
      const values = selection?.values ?? option.optionValues.map((value) => value.name);
      return `${selection?.name ?? `${component.title} (${option.name})`}: ${values.join(", ")}`;
    });
}

export function BundleEditor({
  mode,
  initialTitle,
  initialComponents,
  productAdminUrl,
  componentEditingDisabled = false,
  eligible,
  ineligibilityReason,
}: Props) {
  const shopify = useAppBridge();
  const navigate = useNavigate();
  const fetcher = useFetcher<BundleEditorActionData>();
  const [title, setTitle] = useState(initialTitle);
  const [components, setComponents] = useState(initialComponents);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [validationShown, setValidationShown] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const currentSnapshot = snapshot(title, components);
  const [savedSnapshot, setSavedSnapshot] = useState(currentSnapshot);
  const savedComponentInputs = useRef(
    JSON.stringify(toBundleComponentInputs(initialComponents)),
  );
  const submittedSnapshot = useRef<string | null>(null);
  const submittedComponentInputs = useRef<string | null>(null);
  const lastHandledResponse = useRef<BundleEditorActionData | null>(null);
  const isDirty = currentSnapshot !== savedSnapshot;
  const componentInputsSignature = JSON.stringify(toBundleComponentInputs(components));
  const componentsChanged = componentInputsSignature !== savedComponentInputs.current;
  const blocker = useBlocker(isDirty);
  const isSaving = fetcher.state !== "idle";
  const preview: BundleDraftPreview = useMemo(
    () => previewBundleDraft(title, components),
    [title, components],
  );
  const showComponentIssues =
    !componentEditingDisabled && (mode === "create"
      ? components.length > 0 || validationShown
      : componentsChanged);
  const validationIssues = validationShown || showComponentIssues
    ? preview.issues.filter(
        (issue) => issue.field === "title"
          ? validationShown
          : showComponentIssues,
      )
    : [];
  const actionData = fetcher.data;
  const serverErrors = actionData && !actionData.ok ? actionData : null;

  useEffect(() => {
    if (!isDirty) return;
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    if (!actionData?.ok || lastHandledResponse.current === actionData) return;
    lastHandledResponse.current = actionData;
    setSavedSnapshot(submittedSnapshot.current ?? currentSnapshot);
    window.removeEventListener("beforeunload", warnBeforeUnload);
    if (mode === "edit") {
      if (submittedComponentInputs.current) {
        savedComponentInputs.current = submittedComponentInputs.current;
      }
      setLocalError(null);
      return;
    }
    if (!actionData.productId) return;
    const intent = shopify.intents.invoke;
    if (!intent) {
      setLocalError("The bundle was created. Open it in Shopify admin to set its price and status.");
      return;
    }
    void intent(`edit:${actionData.productId}`).catch((error: unknown) => {
      setLocalError(
        error instanceof Error
          ? `The bundle was created, but Shopify admin could not be opened: ${error.message}`
          : "The bundle was created, but Shopify admin could not be opened.",
      );
    });
  }, [actionData, currentSnapshot, mode, shopify.intents.invoke]);

  async function openProductPicker() {
    setPickerError(null);
    try {
      const picked = await shopify.resourcePicker({
        type: "product",
        action: "add",
        multiple: LIMITS.maxComponents,
        selectionIds: [...new Set(components.map(({ id }) => id))].map((id) => ({ id })),
      });
      if (!picked) return;
      const previousById = new Map<string, BundleDraftComponent[]>();
      for (const component of components) {
        const group = previousById.get(component.id) ?? [];
        group.push(component);
        previousById.set(component.id, group);
      }
      const selected = picked as unknown as PickerProduct[];
      const next: BundleDraftComponent[] = selected.flatMap((product) => {
        const existing = previousById.get(product.id) ?? [];
        const productData = {
          id: product.id,
          title: product.title,
          imageUrl: product.images[0]?.originalSrc ?? existing[0]?.imageUrl ?? null,
          options: product.options.map((option) => ({
            id: option.id,
            name: option.name,
            optionValues: option.values.map((name) => ({ name })),
          })),
        };
        if (existing.length > 0) {
          return existing.map((previous) => ({ ...previous, ...productData }));
        }
        return [{ ...productData, quantity: 1 }];
      });
      if (next.length > LIMITS.maxComponents) {
        setPickerError(`Select no more than ${LIMITS.maxComponents} products.`);
        return;
      }
      setComponents(next);
    } catch (error) {
      setPickerError(error instanceof Error ? error.message : "The product picker could not be opened.");
    }
  }

  function updateQuantity(index: number, value: string) {
    const quantity = value === "" ? 0 : Number(value);
    setComponents((current) =>
      current.map((component, componentIndex) => componentIndex === index
        ? { ...component, quantity }
        : component),
    );
  }

  function submit() {
    setValidationShown(true);
    setLocalError(null);
    if (!title.trim()) return;
    if (
      !componentEditingDisabled &&
      (mode === "create" || componentsChanged) &&
      preview.issues.length > 0
    ) return;
    const componentInputs = componentInputsSignature;
    submittedSnapshot.current = currentSnapshot;
    submittedComponentInputs.current = componentInputs;
    fetcher.submit(
      {
        title,
        ...(mode === "create" || componentsChanged
          ? { components: componentInputs }
          : {}),
        ...(mode === "edit" ? { intent: "save" } : {}),
      },
      { method: "post", encType: "application/x-www-form-urlencoded" },
    );
  }

  function handleDelete() {
    fetcher.submit({ intent: "delete" }, { method: "post" });
  }

  const titleIssue = validationIssues.find((issue) => issue.field === "title") ??
    (!title.trim() && validationShown
      ? { field: "title", message: "Title is required." }
      : undefined);

  return (
    <s-page heading={mode === "create" ? "Create bundle" : "Edit bundle"}>
      <Link to="/app" slot="breadcrumb-actions">Bundles</Link>
      <s-button
        slot="primary-action"
        variant="primary"
        loading={isSaving}
        disabled={isSaving || !eligible}
        onClick={submit}
      >
        {mode === "create" ? "Save and continue" : "Save changes"}
      </s-button>
      <s-button slot="secondary-actions" onClick={() => navigate("/app")} disabled={isSaving}>
        Discard
      </s-button>
      {mode === "edit" && productAdminUrl && (
        <s-button slot="secondary-actions" href={productAdminUrl} target="_top" disabled={isSaving}>
          View product in Shopify admin
        </s-button>
      )}

      {!eligible && (
        <s-banner tone="warning" heading="Bundles are unavailable for this store">
          {ineligibilityReason ?? "This store is not currently eligible to create bundles."}
        </s-banner>
      )}
      {localError && !(mode === "create" && actionData?.ok && actionData.redirectUrl) && (
        <s-banner tone="warning">{localError}</s-banner>
      )}
      {mode === "create" && actionData?.ok && actionData.redirectUrl && localError && (
        <s-banner tone="info" heading="Bundle created">
          {localError}{" "}
          <a href={actionData.redirectUrl} target="_top">Open product in Shopify admin</a>
        </s-banner>
      )}
      {serverErrors && (
        <s-banner tone="critical" heading="Bundle could not be saved">
          {serverErrors.userErrors?.length ? (
            <ul>
              {serverErrors.userErrors.map((error, index) => (
                <li key={`${error.field?.join(".") ?? "error"}-${index}`}>
                  {error.field?.length ? `${error.field.join(".")}: ` : ""}{error.message}
                  {error.code ? ` (${error.code})` : ""}
                </li>
              ))}
            </ul>
          ) : serverErrors.issues?.length ? (
            <ul>
              {serverErrors.issues.map((issue, index) => (
                <li key={`${issue.field}-${index}`}>{issue.message}</li>
              ))}
            </ul>
          ) : (
            serverErrors.message
          )}
        </s-banner>
      )}
      {blocker.state === "blocked" && (
        <s-banner tone="warning" heading="You have unsaved changes">
          <p>Leave this page and discard your changes?</p>
          <s-button onClick={() => blocker.reset()}>Stay on this page</s-button>{" "}
          <s-button variant="secondary" onClick={() => blocker.proceed()}>
            Discard changes
          </s-button>
        </s-banner>
      )}

      <div className={styles.editorGrid}>
        <div className={styles.mainColumn}>
          <s-section heading="Title">
            <s-text-field
              label="Title"
              value={title}
              maxLength={255}
              error={titleIssue?.message ?? undefined}
              onInput={(event) => setTitle(fieldValue(event))}
            />
          </s-section>
          <s-section heading="Products">
            <p>Add the products customers will receive in this bundle.</p>
            {componentEditingDisabled && (
              <s-banner tone="warning">
                This bundle uses a quantity option that this version cannot edit. You can still change its title.
              </s-banner>
            )}
            <s-button onClick={openProductPicker} disabled={isSaving || componentEditingDisabled}>
              Add products
            </s-button>
            {pickerError && <s-banner tone="critical">{pickerError}</s-banner>}
            {components.length === 0 ? (
              <p className={styles.emptyComponents}>No products selected yet.</p>
            ) : (
              <div className={styles.componentList}>
                {components.map((component, index) => (
                  <div className={styles.componentRow} key={`${component.id}-${index}`}>
                    <div className={styles.componentIdentity}>
                      {component.imageUrl ? (
                        <img src={component.imageUrl} alt="" />
                      ) : (
                        <span className={styles.imagePlaceholder} aria-hidden="true">□</span>
                      )}
                      <div>
                        <strong>{component.title}</strong>
                        {selectedOptionText(component).map((text) => (
                          <small key={text}>{text}</small>
                        ))}
                      </div>
                    </div>
                    <div className={styles.componentFields}>
                      <s-number-field
                        label="Quantity"
                        min={1}
                        max={LIMITS.maxQuantity}
                        step={1}
                        value={String(component.quantity)}
                        disabled={componentEditingDisabled || isSaving}
                        onInput={(event) => updateQuantity(index, fieldValue(event))}
                      />
                      <s-button
                        tone="critical"
                        variant="tertiary"
                        disabled={componentEditingDisabled || isSaving}
                        accessibilityLabel={`Remove ${component.title}`}
                        onClick={() => setComponents((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                      >
                        Remove
                      </s-button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </s-section>
        </div>

        <aside className={styles.summaryColumn}>
          <s-section heading="Components">
            <p>
              Bundles can include up to 30 different products, 3 options and 2048 variants.
            </p>
            {!componentEditingDisabled && (
              <ul className={styles.counters}>
                <li>{preview.counts.products}/{LIMITS.maxComponents} bundled products</li>
                <li>{preview.counts.options}/{LIMITS.maxOptions} options</li>
                <li>{preview.counts.variants}/{LIMITS.maxVariants} variants</li>
              </ul>
            )}
            {validationIssues.length > 0 && (
              <div className={styles.validation} role="alert">
                <strong>Fix these issues to continue</strong>
                <ul>
                  {validationIssues.map((issue, index) => (
                    <li key={`${issue.field}-${index}`}>{issue.message}</li>
                  ))}
                </ul>
              </div>
            )}
            {components.length > 0 && (
              <p className={styles.priceHint}>
                Set the bundle price on its product page after saving.
              </p>
            )}
          </s-section>
          {mode === "edit" && (
            <s-section heading="Delete bundle">
              <p>Deleting removes this bundle product from Shopify.</p>
              <s-button commandFor="delete-bundle-dialog" command="--show" tone="critical">
                Delete bundle
              </s-button>
            </s-section>
          )}
        </aside>
      </div>

      {mode === "edit" && (
        <s-modal id="delete-bundle-dialog" heading="Delete this bundle?">
          <p>This permanently deletes the bundle product. Its component products are unchanged.</p>
          <s-button slot="secondary-actions" commandFor="delete-bundle-dialog" command="--hide">
            Cancel
          </s-button>
          <s-button
            slot="primary-action"
            variant="primary"
            tone="critical"
            loading={isSaving}
            onClick={handleDelete}
          >
            Delete bundle
          </s-button>
        </s-modal>
      )}
    </s-page>
  );
}
