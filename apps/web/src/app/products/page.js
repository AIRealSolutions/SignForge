import { PRODUCT_CATEGORIES, productSize } from "../../lib/catalog";
import { formatMoney } from "../../lib/quotes";
import { STARTER_CATALOG } from "../../lib/starterCatalog";
import { getShopContext } from "../../lib/supabase/server";
import { AddProductForm, LoadStarterButton, ProductRow } from "./ProductForms";

export const metadata = { title: "Products · SignForge" };
export const dynamic = "force-dynamic";

function Header({ children }) {
  return (
    <section className="pageHeader">
      <div>
        <p className="eyebrow">Catalog</p>
        <h1 className="pageTitle">Products and prices</h1>
        <p className="pageIntro">What you sell and what you charge. Quotes pull the name, description and price from here; products that are turned off stay on old quotes but are hidden from new ones.</p>
      </div>
      {children}
    </section>
  );
}

export default async function ProductsPage({ searchParams }) {
  const params = await searchParams;
  const query = String(params?.q || "").trim().slice(0, 80);
  const shop = await getShopContext("/products");

  if (!shop) {
    return (
      <main className="appShell">
        <Header />
        <p className="demoBanner">Sample data: this is the starter catalog. Products are saved once Supabase is connected.</p>
        <section className="panel">
          <div className="tableWrap">
            <table className="dataTable">
              <thead><tr><th>Product</th><th>Category</th><th>Size</th><th>Price</th><th>Turnaround</th></tr></thead>
              <tbody>
                {STARTER_CATALOG.map((product) => (
                  <tr key={product.sku}>
                    <td><strong>{product.name}</strong><small>{product.sku}</small></td>
                    <td>{PRODUCT_CATEGORIES[product.category]}</td>
                    <td>{productSize(product)}</td>
                    <td>{formatMoney(product.base_price)}</td>
                    <td>{product.turnaround_days} days</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    );
  }

  const { supabase, organizationId } = shop;
  let request = supabase.from("products")
    .select("id, sku, name, category, description, width_inches, height_inches, material, base_price, setup_fee, turnaround_days, active")
    .eq("organization_id", organizationId)
    .order("active", { ascending: false })
    .order("category")
    .order("name")
    .limit(500);
  if (query) {
    const pattern = `%${query.replace(/[%_,()]/g, " ")}%`;
    request = request.or(`name.ilike.${pattern},sku.ilike.${pattern},material.ilike.${pattern}`);
  }
  const { data: products, error } = await request;
  if (error) throw new Error(`Could not load products: ${error.message}`);
  const { count: total } = await supabase.from("products").select("id", { count: "exact", head: true }).eq("organization_id", organizationId);
  const active = products.filter((product) => product.active).length;

  return (
    <main className="appShell">
      <Header>
        <form className="toolbar" role="search">
          <input aria-label="Search products" defaultValue={query} name="q" placeholder="Search name, SKU or material" type="search" />
          <button className="button secondary compact" type="submit">Search</button>
        </form>
      </Header>

      <section className="metricGrid">
        <div className="metricCard"><span>Products</span><strong>{total ?? products.length}</strong></div>
        <div className="metricCard"><span>On (used in new quotes)</span><strong>{query ? "—" : active}</strong></div>
        <div className="metricCard"><span>Categories</span><strong>{new Set(products.map((product) => product.category)).size}</strong></div>
        <div className="metricCard"><span>Lowest / highest price</span><strong className="metricSmall">{products.length ? `${formatMoney(Math.min(...products.map((p) => Number(p.base_price))))} – ${formatMoney(Math.max(...products.map((p) => Number(p.base_price))))}` : "—"}</strong></div>
      </section>

      <div className="quoteLayout">
        <section className="panel">
          {products.length ? (
            <div className="tableWrap">
              <table className="dataTable productTable">
                <thead><tr><th>Product</th><th>Category</th><th>Size</th><th>Price</th><th>Turnaround</th><th><span className="visuallyHidden">Actions</span></th></tr></thead>
                <tbody>{products.map((product) => <ProductRow key={product.id} product={product} />)}</tbody>
              </table>
            </div>
          ) : query ? (
            <p className="formNote">No products match “{query}”. <a href="/products">Show all</a></p>
          ) : (
            <div className="emptyState">
              <h2>No products yet</h2>
              <p className="formNote">Start with ten common real-estate and vinyl products, then change the prices to yours. Or add your own on the right.</p>
              <LoadStarterButton />
            </div>
          )}
        </section>

        <aside className="panel quoteSummary">
          <div className="panelHeading small"><div><p className="eyebrow">New</p><h2>Add a product</h2></div></div>
          <AddProductForm />
        </aside>
      </div>
    </main>
  );
}
