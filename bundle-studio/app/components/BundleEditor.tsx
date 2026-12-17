import { useEffect, useMemo, useRef, useState } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";
import { Link, useBlocker, useFetcher, useNavigate, useRevalidator } from "react-router";
import { shopifyAdminProductLink } from "../utils/admin-product-navigation";
import type {
  BundleDraftComponent,
  BundleDraftPreview,
} from "../services/bundle-form.shared";
import {
  duplicateOptionSelections,
  previewBundleDraft,
  toBundleComponentInputs,
} from "../services/bundle-form.shared";
import { LIMITS } from "../services/bundle-validation";
import type { ShopifyUserError } from "../services/bundle-domain";
import type { ComponentStockRow } from "../services/bundle-stock.shared";
import {
  BUNDLE_PRODUCT_FILTER_QUERY,
  isBundlePickerProduct,
} from "./bundle-picker.shared";
import { buildBundleOptionsSummary } from "../utils/bundle-options-summary";
import {
  bundleTitleIssue,
  visibleBundleValidationIssues,
} from "../utils/bundle-editor-validation";
import styles from "./bundle-editor.module.css";

export interface BundleEditorActionData {
  ok: boolean;
  productId?: string;
  message?: string;
  issues?: { field: string; message: string }[];
  userErrors?: ShopifyUserError[];
  redirectUrl?: string;
}

/** Publishing state shown in the edit page's Publishing card. */
export interface PublishingCardData {
  /** Product status: DRAFT or ACTIVE. */
  status: string | null;
  /** Whether the bundle is published to the Online Store. */
  published: boolean | null;
  /** False when the store has no Online Store publication at all. */
  onlineStoreAvailable: boolean;
}

interface Props {
  mode: "create" | "edit";
  initialTitle: string;
  initialComponents: BundleDraftComponent[];
  /** Initial "Combine options with matching names" toggle state. */
  initialCombineOptions?: boolean;
  productAdminUrl?: string;
  productId?: string;
  eligible: boolean;
  ineligibilityReason: string | null;
  /** Edit mode only: current publishing state for the Publishing card. */
  publishing?: PublishingCardData;
  stock?: { shopifyTotal: number; isSingleVariant: boolean; rows: ComponentStockRow[]; truncated: boolean };
  stockMismatch?: boolean;
}

interface PickerProduct {
  id: string;
  title: string;
  images: { originalSrc: string }[];
  options: { id: string; name: string; values: string[] }[];
  hasVariantsThatRequiresComponents?: boolean;
  variants?: { requiresComponents?: boolean }[];
}

type QuantityOption = NonNullable<BundleDraftComponent["quantityOption"]>;

interface QuantityOptionDraft {
  componentIndex: number;
  option: QuantityOption;
  errors: string[];
}

function fieldValue(event: Event): string {
  return (event.currentTarget as unknown as { value: string }).value;
}

function snapshot(title: string, components: BundleDraftComponent[], combineOptions: boolean) {
  return JSON.stringify({ title, components, combineOptions });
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

/** Real (non-implicit-Title) options of a component. */
function realOptions(component: BundleDraftComponent) {
  return component.options.filter(
    (option) => !(option.name === "Title" && option.optionValues.length === 1),
  );
}

function isSelected(
  component: BundleDraftComponent,
  componentOptionId: string,
  value: string,
): boolean {
  const selection = component.optionSelections?.find(
    (item) => item.componentOptionId === componentOptionId,
  );
  if (selection) return (selection.values ?? component.options.find((option) => option.id === componentOptionId)?.optionValues.map((item) => item.name) ?? []).includes(value);
  return true;
}

export function BundleEditor({
  mode,
  initialTitle,
  initialComponents,
  initialCombineOptions = false,
  productAdminUrl,
  productId,
  eligible,
  ineligibilityReason,
  publishing,
  stock,
  stockMismatch,
}: Props) {
  const shopify = useAppBridge();
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const fetcher = useFetcher<BundleEditorActionData>();
  const publishFetcher = useFetcher<BundleEditorActionData>();
  const [title, setTitle] = useState(initialTitle);
  const [components, setComponents] = useState(initialComponents);
  const [combineOptions, setCombineOptions] = useState(initialCombineOptions);
  const [pickerError, setPickerError] = useState<string | null>(null);
  /** Presses of "Save and continue" / "Save changes"; validation is visible after the first. */
  const [submitAttempt, setSubmitAttempt] = useState(0);
  const [quantityOptionDraft, setQuantityOptionDraft] = useState<QuantityOptionDraft | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const validationBoxRef = useRef<HTMLDivElement | null>(null);
  const currentSnapshot = snapshot(title, components, combineOptions);
  const [savedSnapshot, setSavedSnapshot] = useState(currentSnapshot);
  /** Baseline of (components + combine toggle) as last saved on the server. */
  const savedComponentsSignature = useRef(
    JSON.stringify({
      components: toBundleComponentInputs(initialComponents),
      combineOptions: initialCombineOptions,
    }),
  );
  const submittedSnapshot = useRef<string | null>(null);
  const submittedComponentsSignature = useRef<string | null>(null);
  const lastHandledResponse = useRef<BundleEditorActionData | null>(null);
  const isDirty = currentSnapshot !== savedSnapshot;
  const componentInputsSignature = JSON.stringify(
    toBundleComponentInputs(components),
  );
  const componentsChanged =
    JSON.stringify({ components: JSON.parse(componentInputsSignature), combineOptions }) !==
    savedComponentsSignature.current;
  const blocker = useBlocker(isDirty);
  const isSaving = fetcher.state !== "idle";
  const preview: BundleDraftPreview = useMemo(
    () => previewBundleDraft(title, components, combineOptions),
    [title, components, combineOptions],
  );
  const optionsSummary = useMemo(
    () => buildBundleOptionsSummary(components, combineOptions),
    [components, combineOptions],
  );
  // Form-level validation shows only after the first save attempt, then
  // updates live as the merchant fixes the draft.
  const validationIssues = visibleBundleValidationIssues(submitAttempt, preview.issues);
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
      if (submittedComponentsSignature.current) {
        savedComponentsSignature.current = submittedComponentsSignature.current;
      }
      setLocalError(null);
      return;
    }
    if (!actionData.productId) return;
    const productUrl = shopifyAdminProductLink(actionData.productId);
    if (!productUrl) {
      setLocalError("The bundle was created. Open it in Shopify admin to set its price and status.");
      return;
    }
    window.open(productUrl, "_top");
  }, [actionData, currentSnapshot, mode]);

  // Refresh the publishing card after publish/unpublish actions finish.
  useEffect(() => {
    if (publishFetcher.state === "idle" && publishFetcher.data) {
      revalidator.revalidate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publishFetcher.state, publishFetcher.data]);

  // After a failed attempt, move focus to the validation message (focus
  // also scrolls it into view). Only fires per attempt, not per issue
  // change, so live updates never steal focus while the merchant types.
  useEffect(() => {
    if (submitAttempt === 0) return;
    validationBoxRef.current?.focus();
  }, [submitAttempt]);

  async function openProductPicker() {
    setPickerError(null);
    try {
      const picked = await shopify.resourcePicker({
        type: "product",
        action: "add",
        multiple: LIMITS.maxComponents,
        filter: { variants: false, query: BUNDLE_PRODUCT_FILTER_QUERY },
        selectionIds: [...new Set(components.filter((component) => !isBundlePickerProduct(component)).map(({ id }) => id))].map((id) => ({ id })),
      });
      if (!picked) return;
      const previousById = new Map<string, BundleDraftComponent[]>();
      for (const component of components) {
        const group = previousById.get(component.id) ?? [];
        group.push(component);
        previousById.set(component.id, group);
      }
      const selected = picked as unknown as PickerProduct[];
      const selectedBundleProducts = selected.filter(isBundlePickerProduct);
      if (selectedBundleProducts.length > 0) {
        setPickerError("Bundle products can’t be added as components and were skipped.");
      }
      const next: BundleDraftComponent[] = selected.filter((product) => !isBundlePickerProduct(product)).flatMap((product) => {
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

  function updateQuantityOptionValue(componentIndex: number, valueIndex: number, value: string) {
    const quantity = value === "" ? 0 : Number(value);
    if (quantityOptionDraft?.componentIndex === componentIndex) {
      setQuantityOptionDraft((draft) => draft && draft.componentIndex === componentIndex
        ? {
            ...draft,
            errors: [],
            option: {
              ...draft.option,
              values: draft.option.values.map((item, itemIndex) => itemIndex === valueIndex
                ? { ...item, quantity }
                : item),
            },
          }
        : draft);
      return;
    }
    setComponents((current) =>
      current.map((component, index) => {
        if (index !== componentIndex || !component.quantityOption) return component;
        const values = component.quantityOption.values.map((item, itemIndex) =>
          itemIndex === valueIndex
            ? { ...item, quantity }
            : item,
        );
        return { ...component, quantityOption: { ...component.quantityOption, values } };
      }),
    );
  }

  function updateQuantityOptionName(componentIndex: number, valueIndex: number, name: string) {
    if (quantityOptionDraft?.componentIndex === componentIndex) {
      setQuantityOptionDraft((draft) => draft && draft.componentIndex === componentIndex
        ? {
            ...draft,
            errors: [],
            option: {
              ...draft.option,
              values: draft.option.values.map((item, itemIndex) => itemIndex === valueIndex
                ? { ...item, name }
                : item),
            },
          }
        : draft);
      return;
    }
    setComponents((current) => current.map((component, index) => {
      if (index !== componentIndex || !component.quantityOption) return component;
      return {
        ...component,
        quantityOption: {
          ...component.quantityOption,
          values: component.quantityOption.values.map((item, itemIndex) => itemIndex === valueIndex
            ? { ...item, name }
            : item),
        },
      };
    }));
  }

  function startQuantityOption(index: number) {
    setQuantityOptionDraft({
      componentIndex: index,
      option: {
        name: "Quantity",
        values: [
          { name: "1", quantity: 1 },
          { name: "2", quantity: 2 },
          { name: "", quantity: 3 },
        ],
      },
      errors: [],
    });
  }

  function cancelQuantityOption() {
    setQuantityOptionDraft(null);
  }

  function doneQuantityOption() {
    if (!quantityOptionDraft) return;
    const { componentIndex, option } = quantityOptionDraft;
    const values = option.values.length > 2 && !option.values.at(-1)?.name.trim()
      ? option.values.slice(0, -1)
      : option.values;
    const errors: string[] = [];
    if (values.length < 2) errors.push("Add at least two quantity values.");
    if (values.some((value) => !value.name.trim())) errors.push("Enter an option value for each row.");
    if (new Set(values.map((value) => value.name)).size !== values.length) {
      errors.push("Quantity option values must be unique.");
    }
    if (errors.length > 0) {
      setQuantityOptionDraft({ ...quantityOptionDraft, errors });
      return;
    }
    setComponents((current) => current.map((component, index) => index === componentIndex
      ? { ...component, quantityOption: { ...option, values } }
      : component));
    setQuantityOptionDraft(null);
  }

  function removeQuantityOption(index: number) {
    setComponents((current) =>
      current.map((component, componentIndex) => {
        if (componentIndex !== index) return component;
        const rest = { ...component };
        delete rest.quantityOption;
        return { ...rest, quantity: 1 };
      }),
    );
  }

  function addQuantityOptionValue(index: number) {
    if (quantityOptionDraft?.componentIndex === index) {
      setQuantityOptionDraft((draft) => {
        if (!draft || draft.componentIndex !== index || draft.option.values.length >= 10) return draft;
        const quantities = draft.option.values.map((value) => value.quantity);
        const nextQuantity = Math.min(LIMITS.maxQuantity, Math.max(1, Math.max(0, ...quantities) + 1));
        const values = [...draft.option.values];
        if (values.at(-1) && !values.at(-1)!.name.trim()) {
          values[values.length - 1] = { ...values.at(-1)!, name: String(values.at(-1)!.quantity) };
        }
        values.push({ name: "", quantity: nextQuantity });
        return { ...draft, errors: [], option: { ...draft.option, values } };
      });
      return;
    }
    setComponents((current) =>
      current.map((component, componentIndex) => {
        if (componentIndex !== index || !component.quantityOption) return component;
        const quantities = component.quantityOption.values.map((value) => value.quantity);
        const nextQuantity = Math.min(
          LIMITS.maxQuantity,
          Math.max(1, (Math.max(0, ...quantities) || 0) + 1),
        );
        return {
          ...component,
          quantityOption: {
            ...component.quantityOption,
            values: [
              ...component.quantityOption.values,
              { name: String(nextQuantity), quantity: nextQuantity },
            ],
          },
        };
      }),
    );
  }

  function removeQuantityOptionValue(index: number, valueIndex: number) {
    if (quantityOptionDraft?.componentIndex === index) {
      setQuantityOptionDraft((draft) => draft && draft.componentIndex === index
        ? { ...draft, errors: [], option: { ...draft.option, values: draft.option.values.filter((_, itemIndex) => itemIndex !== valueIndex) } }
        : draft);
      return;
    }
    setComponents((current) =>
      current.map((component, componentIndex) => {
        if (componentIndex !== index || !component.quantityOption) return component;
        const values = component.quantityOption.values.filter(
          (_, itemIndex) => itemIndex !== valueIndex,
        );
        return { ...component, quantityOption: { ...component.quantityOption, values } };
      }),
    );
  }

  function duplicateComponent(index: number) {
    setComponents((current) => {
      if (current.length >= LIMITS.maxComponents) return current;
      const source = current[index]!;
      const rowsOfProduct = current.filter((component) => component.id === source.id);
      const copy: BundleDraftComponent = {
        ...source,
        optionSelections: duplicateOptionSelections(source, rowsOfProduct),
        quantityOption: source.quantityOption
          ? {
              name: `${source.quantityOption.name} (${rowsOfProduct.length + 1})`,
              values: source.quantityOption.values.map((value) => ({ ...value })),
            }
          : undefined,
      };
      const next = [...current];
      next.splice(index + 1, 0, copy);
      return next;
    });
  }

  function removeComponent(index: number) {
    setComponents((current) => current.filter((_, itemIndex) => itemIndex !== index));
  }

  function toggleOptionValue(
    componentIndex: number,
    componentOptionId: string,
    value: string,
  ) {
    setComponents((current) =>
      current.map((component, index) => {
        if (index !== componentIndex) return component;
        const selections = component.optionSelections ?? component.options.map(
          (option) => ({
            componentOptionId: option.id,
            values: option.optionValues.map((optionValue) => optionValue.name),
          }),
        );
        return {
          ...component,
          optionSelections: selections.map((selection) => {
            if (selection.componentOptionId !== componentOptionId) return selection;
            const values = selection.values ?? component.options.find((option) => option.id === componentOptionId)?.optionValues.map((item) => item.name) ?? [];
            const selected = values.includes(value);
            return {
              ...selection,
              values: selected
                ? values.filter((item) => item !== value)
                : [...values, value],
            };
          }),
        };
      }),
    );
  }

  function submit() {
    setSubmitAttempt((attempt) => attempt + 1);
    setLocalError(null);
    if (!title.trim()) return;
    if (
      (mode === "create" || componentsChanged) &&
      preview.issues.length > 0
    ) return;
    submittedSnapshot.current = currentSnapshot;
    submittedComponentsSignature.current = JSON.stringify({
      components: JSON.parse(componentInputsSignature),
      combineOptions,
    });
    fetcher.submit(
      {
        title,
        ...(mode === "create" || componentsChanged
          ? { components: componentInputsSignature, combineOptions: String(combineOptions) }
          : {}),
        ...(mode === "edit" ? { intent: "save" } : {}),
      },
      { method: "post", encType: "application/x-www-form-urlencoded" },
    );
  }

  function handleDelete() {
    fetcher.submit({ intent: "delete" }, { method: "post" });
  }

  function handlePublish() {
    publishFetcher.submit({ intent: "publish" }, { method: "post" });
  }

  function handleUnpublish() {
    publishFetcher.submit({ intent: "unpublish" }, { method: "post" });
  }

  const titleIssue = bundleTitleIssue(submitAttempt, title, validationIssues);
  const combineDisabled =
    preview.combinableGroups.length === 0 && !combineOptions;

  return (
    <s-page heading={mode === "edit" ? "Edit bundle" : undefined}>
      {mode === "edit" && <Link to="/app" slot="breadcrumb-actions">Bundles</Link>}
      {mode === "edit" && <s-button
        slot="primary-action"
        variant="primary"
        loading={isSaving}
        disabled={isSaving || !eligible}
        onClick={submit}
      >
        Save changes
      </s-button>}
      {mode === "edit" && <s-button slot="secondary-actions" onClick={() => navigate("/app")} disabled={isSaving}>
        Discard
      </s-button>}
      {mode === "edit" && productAdminUrl && (
        <s-button slot="secondary-actions" href={shopifyAdminProductLink(productId) ?? productAdminUrl} target="_top" disabled={isSaving}>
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
          <a href={shopifyAdminProductLink(actionData.productId) ?? actionData.redirectUrl} target="_top">Open product in Shopify admin</a>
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

      {mode === "create" && <div className={styles.createHeading}>
        <s-button variant="tertiary" accessibilityLabel="Back to bundles" onClick={() => navigate("/app")} disabled={isSaving}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5M7.5 10H17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </s-button>
        <h1>Create bundle</h1>
      </div>}
      <div className={`${styles.editorGrid} ${mode === "create" ? styles.createGrid : ""}`}>
        <div className={`${styles.mainColumn} ${mode === "create" ? styles.createMainColumn : ""}`}>
          <s-section heading={mode === "edit" ? "Title" : undefined}>
            <div className={mode === "create" ? styles.titleField : undefined}>
              <s-text-field
                label="Title"
                value={title}
                maxLength={mode === "edit" ? 255 : undefined}
                placeholder={mode === "create" ? "T-Shirt Bundle" : undefined}
                error={titleIssue?.message ?? undefined}
                onInput={(event) => {
                  const value = fieldValue(event);
                  const limitedValue = mode === "create" ? value.slice(0, 255) : value;
                  if (value !== limitedValue) {
                    (event.currentTarget as unknown as { value: string }).value = limitedValue;
                  }
                  setTitle(limitedValue);
                }}
              />
            </div>
          </s-section>
          <s-section heading={mode === "edit" && components.length === 0 ? "Products" : undefined}>
            {mode === "create" && components.length === 0 ? (
              <div className={styles.emptyProducts}>
                <svg className={styles.emptyProductsArt} viewBox="0 0 152 112" aria-hidden="true">
                  <circle cx="76" cy="59" r="47" fill="var(--p-color-bg-surface-secondary, #f1f2f3)" />
                  <rect x="42" y="10" width="70" height="89" rx="5" fill="var(--p-color-bg-surface, #ffffff)" stroke="var(--p-color-border, #dfe3e8)" strokeWidth="2" />
                  <path d="M47 17h60v8H47z" fill="var(--p-color-bg-surface-secondary, #e9ecef)" />
                  <path d="M53 62h48M53 68h30" stroke="var(--p-color-border, #dfe3e8)" strokeWidth="2.5" strokeLinecap="round" />
                  <rect x="26" y="27" width="29" height="33" rx="3" fill="var(--p-color-bg-surface, #ffffff)" stroke="var(--p-color-border, #dfe3e8)" strokeWidth="1.5" />
                  <path d="M37 34h7l2 7-3 7h-6l-3-4 2-6z" fill="#e2a23a" />
                  <rect x="57" y="38" width="29" height="32" rx="3" fill="var(--p-color-bg-surface, #ffffff)" stroke="var(--p-color-border, #dfe3e8)" strokeWidth="1.5" />
                  <path d="M66 45h11v15H66z" fill="#df6c5f" />
                  <rect x="88" y="50" width="29" height="32" rx="3" fill="var(--p-color-bg-surface, #ffffff)" stroke="var(--p-color-border, #dfe3e8)" strokeWidth="1.5" />
                  <path d="M94 59a8 8 0 0 1 16 0v10H94z" fill="#57a5ad" />
                  <path d="M53 83h24" stroke="var(--p-color-border, #dfe3e8)" strokeWidth="2.5" strokeLinecap="round" />
                  <path d="M54 94h22" stroke="#008060" strokeWidth="5" strokeLinecap="round" />
                </svg>
                <strong>Select the products you want to bundle.</strong>
                <s-button variant="primary" onClick={openProductPicker} disabled={isSaving}>Select products</s-button>
              </div>
            ) : (
              <>
                {mode === "edit" && components.length === 0 && <p>Add the products customers will receive in this bundle.</p>}
                {components.length > 0 ? (
                  <div className={styles.productsHeader}>
                    <h2 className={styles.cardTitle}>Products</h2>
                    <s-button onClick={openProductPicker} disabled={isSaving}>Add products</s-button>
                  </div>
                ) : (
                  <s-button onClick={openProductPicker} disabled={isSaving}>Add products</s-button>
                )}
                {mode === "edit" && components.length > 0 && <p>Add the products customers will receive in this bundle.</p>}
              </>
            )}
            {pickerError && <s-banner tone="critical">{pickerError}</s-banner>}
            {components.length === 0 && mode === "edit" ? (
              <p className={styles.emptyComponents}>No products selected yet.</p>
            ) : components.length > 0 ? (
              <div className={styles.componentList}>
                {components.map((component, index) => {
                  const menuId = `component-menu-${index}`;
                  const isDraftOption = quantityOptionDraft?.componentIndex === index;
                  const quantityOption = isDraftOption
                    ? quantityOptionDraft.option
                    : component.quantityOption;
                  const quantityOptionErrors = isDraftOption ? quantityOptionDraft.errors : [];
                  // The draft always keeps one empty trailing row to add the next
                  // value; the real value count excludes it (max 10 values).
                  const namedQuantityValues = quantityOption
                    ? quantityOption.values.filter((value) => value.name.trim()).length
                    : 0;
                  return (
                    <div className={styles.componentRow} key={`${component.id}-${index}`}>
                      <div className={styles.componentRowPanel}>
                        <div className={styles.componentRowHead}>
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
                              {component.quantityOption && (
                                <small>
                                  Quantity option &quot;{component.quantityOption.name}&quot;:{" "}
                                  {component.quantityOption.values
                                    .map((value) => value.quantity)
                                    .join(", ")}
                                </small>
                              )}
                            </div>
                          </div>
                          <div className={styles.componentFields}>
                            {!quantityOption && (
                              <s-number-field
                                label="Quantity"
                                min={1}
                                max={LIMITS.maxQuantity}
                                step={1}
                                value={String(component.quantity)}
                                disabled={isSaving}
                                onInput={(event) => updateQuantity(index, fieldValue(event))}
                              />
                            )}
                            <div className={styles.componentAction}>
                              <s-button
                                variant="tertiary"
                                icon="menu-horizontal"
                                accessibilityLabel={`More actions for ${component.title}`}
                                commandFor={menuId}
                                command="--show"
                                disabled={isSaving}
                              />
                              <s-menu id={menuId} accessibilityLabel={`Actions for ${component.title}`}>
                              <s-button
                                commandFor={menuId}
                                command="--hide"
                                onClick={() => component.quantityOption
                                  ? removeQuantityOption(index)
                                  : startQuantityOption(index)}
                              >
                                {component.quantityOption
                                  ? "Remove quantity option"
                                  : "Add quantity as an option"}
                              </s-button>
                              <s-button
                                commandFor={menuId}
                                command="--hide"
                                disabled={components.length >= LIMITS.maxComponents || isSaving}
                                onClick={() => duplicateComponent(index)}
                              >
                                Duplicate product
                              </s-button>
                              <s-button
                                commandFor={menuId}
                                command="--hide"
                                tone="critical"
                                onClick={() => removeComponent(index)}
                              >
                                Remove product
                              </s-button>
                              </s-menu>
                            </div>
                          </div>
                        </div>
                        {quantityOption && (
                          <div className={styles.quantityOptionEditor}>
                            <div className={styles.quantityOptionHeader}>
                              <strong>{quantityOption.name}</strong>
                              {isDraftOption && <div className={styles.quantityOptionActions}>
                                <s-button variant="secondary" disabled={isSaving} onClick={cancelQuantityOption}>Cancel</s-button>
                                <s-button variant="primary" disabled={isSaving} onClick={doneQuantityOption}>Done</s-button>
                              </div>}
                            </div>
                            <div className={styles.quantityOptionColumns} aria-hidden="true">
                              <strong>Option value</strong><strong>Quantity</strong><span />
                            </div>
                            {quantityOption.values.map((value, valueIndex) => {
                              const isTrailingDraftRow =
                                isDraftOption &&
                                valueIndex === quantityOption.values.length - 1 &&
                                !value.name.trim();
                              return (
                                <div className={styles.quantityValueRow} key={`${value.name}-${valueIndex}`}>
                                  <s-text-field
                                    label={`Option value for ${component.title}`}
                                    labelAccessibilityVisibility="exclusive"
                                    value={value.name}
                                    disabled={isSaving}
                                    onInput={(event) => updateQuantityOptionName(index, valueIndex, fieldValue(event))}
                                  />
                                  <div className={styles.quantityValueInput}>
                                    <span aria-hidden="true">×</span>
                                    <s-number-field
                                      label={`Quantity for ${component.title}`}
                                      labelAccessibilityVisibility="exclusive"
                                      min={1}
                                      max={LIMITS.maxQuantity}
                                      step={1}
                                      value={String(value.quantity)}
                                      disabled={isSaving}
                                      onInput={(event) => updateQuantityOptionValue(index, valueIndex, fieldValue(event))}
                                    />
                                  </div>
                                  {!isTrailingDraftRow && (
                                    <s-button
                                      variant="tertiary"
                                      tone="critical"
                                      accessibilityLabel={`Remove quantity ${value.name || value.quantity}`}
                                      disabled={isSaving}
                                      onClick={() => removeQuantityOptionValue(index, valueIndex)}
                                    >
                                      ×
                                    </s-button>
                                  )}
                                </div>
                              );
                            })}
                            {quantityOptionErrors.length > 0 && <ul className={styles.quantityOptionErrors} role="alert">
                              {quantityOptionErrors.map((error) => <li key={error}>{error}</li>)}
                            </ul>}
                            <s-button
                              variant="secondary"
                              disabled={isSaving
                                || (isDraftOption
                                  ? namedQuantityValues >= 10
                                  : quantityOption.values.length >= 10)}
                              onClick={() => addQuantityOptionValue(index)}
                            >
                              Add quantity
                            </s-button>
                          </div>
                        )}
                        {realOptions(component).length > 0 && (
                          <div className={styles.valueSelection}>
                            {realOptions(component).map((option) => (
                              <fieldset className={styles.valueOption} key={option.id}>
                                <legend>{option.name}: included values</legend>
                                <div className={styles.valueGrid}>
                                  {option.optionValues.map((optionValue) => (
                                    <s-checkbox
                                      key={optionValue.name}
                                      label={optionValue.name}
                                      checked={isSelected(component, option.id, optionValue.name)}
                                      disabled={isSaving}
                                      onChange={() =>
                                        toggleOptionValue(index, option.id, optionValue.name)
                                      }
                                    />
                                  ))}
                                </div>
                              </fieldset>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
            {components.length > 0 && <p className={styles.combineNote}>
              Use each product&apos;s &quot;⋯&quot; menu to add quantity options, duplicate a
              product with its own value selection, or remove it.
            </p>}
          </s-section>
          {(mode === "edit" || components.some((component) => realOptions(component).length > 0)) && <s-section heading={mode === "edit" ? "Options" : undefined}>
            {mode === "create" && <h2 className={styles.cardTitle}>Options</h2>}
            <s-checkbox
              label="Combine options with matching names"
              checked={combineOptions}
              disabled={combineDisabled || isSaving}
              onChange={(event) => {
                const checkbox = event.currentTarget as unknown as { checked: boolean };
                setCombineOptions(checkbox.checked);
              }}
            />
            {combineDisabled && preview.blockedGroups.length > 0 && (
              <p className={styles.combineNote}>
                Combining isn&apos;t possible right now.
              </p>
            )}
            {preview.combinableGroups.length > 0 && (
              <div className={styles.combineNote}>
                {combineOptions ? "Combining:" : "Can combine:"}
                <ul>
                  {preview.combinableGroups.map((group) => (
                    <li key={group.optionName}>
                      &quot;{group.optionName}&quot; into one selector shared by{" "}
                      {group.productTitles.join(", ")}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {combineOptions && preview.blockedGroups.length > 0 && (
              <s-banner tone="warning" heading="Some options with matching names can't be combined">
                <ul>
                  {preview.blockedGroups.map((group) => (
                    <li key={`${group.optionName}-${group.reason}`}>
                      &quot;{group.optionName}&quot; ({group.productTitles.join(", ")}): {group.reason}.
                    </li>
                  ))}
                </ul>
              </s-banner>
            )}
            {!combineOptions && preview.blockedGroups.length > 0 && (
              <p className={styles.combineNote}>
                Not all matching options can be combined:{" "}
                {preview.blockedGroups
                  .map((group) => `&quot;${group.optionName}&quot; (${group.reason})`)
                  .join("; ")}.
              </p>
            )}
          </s-section>}
        </div>

        <aside className={`${styles.summaryColumn} ${mode === "create" ? styles.createSummaryColumn : ""}`}>
          <s-section heading={mode === "edit" ? "Components" : undefined}>
            {mode === "create" && <h2 className={styles.cardTitle}>Components</h2>}
            <p>
              Bundles can include up to 30 different products, 3 options and 2048 variants.
            </p>
            <ul className={styles.counters}>
              <li>{preview.counts.products}/{LIMITS.maxComponents} bundled products</li>
              <li>{preview.counts.options}/{LIMITS.maxOptions} options</li>
              <li>{preview.counts.variants}/{LIMITS.maxVariants} variants</li>
            </ul>
            {optionsSummary.length > 0 && <div className={styles.optionsSummary}>
              <hr className={styles.cardDivider} />
              <h3>Options</h3>
              <p>Buyers will be able to choose from these options.</p>
              <dl>
                {optionsSummary.map((option) => (
                  <div className={styles.optionsSummaryRow} key={option.name}>
                    <dt>{option.name}</dt>
                    <dd>{option.values.map((value, index) => (
                      <span className={styles.optionChip} key={`${value}-${index}`}>{value}</span>
                    ))}</dd>
                  </div>
                ))}
              </dl>
            </div>}
            {validationIssues.length > 0 && (
              <div
                className={styles.validation}
                role="alert"
                tabIndex={-1}
                ref={validationBoxRef}
              >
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
            {mode === "create" && <>
              <hr className={styles.cardDivider} />
              <div className={styles.continueButton}><s-button variant="primary" inlineSize="fill" loading={isSaving} disabled={isSaving || !eligible} onClick={submit}>Save and continue</s-button></div>
            </>}
          </s-section>
          {mode === "edit" && stock && (
            <s-section heading="Stock">
              <p>{stock.isSingleVariant ? "Shopify bundle stock" : "Shopify total inventory across variants"}: <strong>{stock.shopifyTotal}</strong></p>
              {stockMismatch && (
                <s-banner tone="warning">
                  The component calculation differs from Shopify&apos;s bundle stock. Shopify&apos;s number above is authoritative.
                </s-banner>
              )}
              <p>Component limits use sellable inventory across locations. Shopify&apos;s bundle quantity above is authoritative.</p>
              {stock.truncated && (
                <s-banner tone="warning">Some components have more than 250 selected variants; component details may be incomplete.</s-banner>
              )}
              {stock.rows.length === 0 ? <p>No component stock details are available.</p> : (
                <ul className={styles.stockList}>
                  {stock.rows.map((row, index) => (
                    <li key={`${row.componentId}-${row.variantId}-${row.quantityName ?? row.requiredQuantity}-${index}`}>
                      <strong>{row.componentTitle}</strong>
                      {row.variantTitle !== "Default Title" && ` · ${row.variantTitle}`}
                      {row.unconstrained ? (
                        <span> — does not limit stock ({row.tracked ? "continue selling" : "inventory untracked"})</span>
                      ) : row.unknown ? (
                        <span> — availability not returned by Shopify</span>
                      ) : (
                        <span>
                          {row.quantityName ? ` — ${row.quantityName} (qty ${row.requiredQuantity})` : ` — ${row.requiredQuantity} per bundle`}
                          {`: ${row.available} available ÷ ${row.requiredQuantity} = ${row.bundlesAllowed} bundles`}
                          {row.limiting && <strong> · limiting component</strong>}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </s-section>
          )}
          {mode === "edit" && publishing && (
            <s-section heading="Publishing">
              <ul className={styles.publishingList}>
                <li>
                  Status:{" "}
                  <s-badge tone={publishing.status === "ACTIVE" ? "success" : "info"}>
                    {publishing.status ?? "unknown"}
                  </s-badge>
                </li>
                <li>
                  Published to Online Store:{" "}
                  {publishing.onlineStoreAvailable
                    ? publishing.published
                      ? "yes"
                      : "no"
                    : "Online Store channel not available"}
                </li>
              </ul>
              {publishFetcher.data && !publishFetcher.data.ok && (
                <s-banner tone="critical" heading="Publishing action failed">
                  {publishFetcher.data.userErrors?.length
                    ? publishFetcher.data.userErrors.map((error) => error.message).join(" | ")
                    : publishFetcher.data.message}
                </s-banner>
              )}
              <div className={styles.publishingButtons}>
                <s-button
                  variant="primary"
                  loading={publishFetcher.state !== "idle"}
                  disabled={
                    publishFetcher.state !== "idle" ||
                    !publishing.onlineStoreAvailable ||
                    (publishing.status === "ACTIVE" && publishing.published === true)
                  }
                  onClick={handlePublish}
                >
                  Set to Active and publish to Online Store
                </s-button>
                <s-button
                  loading={publishFetcher.state !== "idle"}
                  disabled={
                    publishFetcher.state !== "idle" ||
                    (publishing.status === "DRAFT" && publishing.published === false)
                  }
                  onClick={handleUnpublish}
                >
                  Unpublish / set to Draft
                </s-button>
              </div>
              <p className={styles.priceHint}>
                Publishing makes the bundle visible on your storefront. New
                bundles start as drafts.
              </p>
            </s-section>
          )}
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
