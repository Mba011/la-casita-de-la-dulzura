export async function onRequestGet({ env }) {
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS direct_sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      description TEXT NOT NULL,
      amount INTEGER NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'Efectivo',
      sale_date TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`).run();
    const directSales = await env.DB.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN sale_date = date('now','-3 hours') THEN amount ELSE 0 END),0) AS today,
        COALESCE(SUM(CASE WHEN sale_date >= date('now','-3 hours','-' || ((CAST(strftime('%w',date('now','-3 hours')) AS INTEGER)+6)%7) || ' days') THEN amount ELSE 0 END),0) AS week,
        COALESCE(SUM(CASE WHEN sale_date >= date('now','-3 hours','start of month') THEN amount ELSE 0 END),0) AS month,
        COALESCE(SUM(amount),0) AS total,
        SUM(CASE WHEN sale_date = date('now','-3 hours') THEN 1 ELSE 0 END) AS count_today
      FROM direct_sales
    `).first();
    const orders = await env.DB.prepare(`
      SELECT
        COUNT(*) AS total_orders,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_orders,
        SUM(CASE WHEN status = 'accepted' THEN 1 ELSE 0 END) AS accepted_orders,
        SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) AS delivered_orders,
        SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected_orders,
        COALESCE(SUM(CASE WHEN status = 'delivered' THEN total ELSE 0 END), 0) AS delivered_sales,
        COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN
          CASE WHEN deposit > 0 THEN deposit ELSE total END
        ELSE 0 END), 0) AS confirmed_payments,
        COALESCE(SUM(CASE WHEN status = 'delivered'
          AND date(created_at, '-3 hours') = date('now', '-3 hours')
          THEN total ELSE 0 END), 0) AS sales_today,
        SUM(CASE WHEN date(created_at, '-3 hours') = date('now', '-3 hours')
          THEN 1 ELSE 0 END) AS orders_today,
        COALESCE(SUM(CASE WHEN status = 'delivered'
          AND date(created_at, '-3 hours') >= date(
            'now', '-3 hours',
            '-' || ((CAST(strftime('%w', date('now', '-3 hours')) AS INTEGER) + 6) % 7) || ' days'
          ) THEN total ELSE 0 END), 0) AS sales_week,
        SUM(CASE WHEN date(created_at, '-3 hours') >= date(
            'now', '-3 hours',
            '-' || ((CAST(strftime('%w', date('now', '-3 hours')) AS INTEGER) + 6) % 7) || ' days'
          ) THEN 1 ELSE 0 END) AS orders_week,
        COALESCE(SUM(CASE WHEN status = 'delivered'
          AND date(created_at, '-3 hours') >= date('now', '-3 hours', 'start of month')
          THEN total ELSE 0 END), 0) AS sales_month,
        SUM(CASE WHEN date(created_at, '-3 hours') >= date('now', '-3 hours', 'start of month')
          THEN 1 ELSE 0 END) AS orders_month
      FROM orders
    `).first();

    const reviews = await env.DB.prepare(`
      SELECT COUNT(*) AS review_count,
             COALESCE(ROUND(AVG(rating), 1), 0) AS average_rating
      FROM reviews
    `).first();

    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS site_visit_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        visitor_hash TEXT NOT NULL,
        page_path TEXT NOT NULL,
        visited_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `).run();
    const siteVisits = await env.DB.prepare(`
      SELECT
        COUNT(*) AS total_views,
        COUNT(DISTINCT visitor_hash) AS unique_visitors,
        SUM(CASE WHEN date(visited_at, '-3 hours') = date('now', '-3 hours')
          THEN 1 ELSE 0 END) AS views_today,
        COUNT(DISTINCT CASE WHEN date(visited_at, '-3 hours') = date('now', '-3 hours')
          THEN visitor_hash END) AS unique_today,
        COUNT(DISTINCT CASE WHEN date(visited_at, '-3 hours') >= date('now', '-3 hours', 'start of month')
          THEN visitor_hash END) AS unique_month
      FROM site_visit_events
    `).first();

    const deliveredOrders = await env.DB.prepare(`
      SELECT items_json FROM orders WHERE status = 'delivered'
    `).all();

    const productTotals = new Map();
    for (const order of deliveredOrders.results || []) {
      let items = [];
      try {
        items = JSON.parse(order.items_json || "[]");
      } catch {
        continue;
      }
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const name = String(item.name || item.product_name || item.title || "Producto").trim();
        const quantity = Number(item.quantity ?? item.qty ?? 1);
        if (!Number.isFinite(quantity) || quantity <= 0) continue;
        const current = productTotals.get(name) || 0;
        productTotals.set(name, current + quantity);
      }
    }

    const topProducts = [...productTotals.entries()]
      .map(([name, quantity]) => ({ name, quantity }))
      .sort((a, b) => b.quantity - a.quantity)
      .slice(0, 5);

    return Response.json({
      success: true,
      stats: {
        total_orders: orders?.total_orders || 0,
        pending_orders: orders?.pending_orders || 0,
        accepted_orders: orders?.accepted_orders || 0,
        delivered_orders: orders?.delivered_orders || 0,
        rejected_orders: orders?.rejected_orders || 0,
        delivered_sales: (orders?.delivered_sales || 0) + (directSales?.total || 0),
        confirmed_payments: (orders?.confirmed_payments || 0) + (directSales?.total || 0),
        sales_today: (orders?.sales_today || 0) + (directSales?.today || 0),
        direct_sales_today: directSales?.count_today || 0,
        direct_sales_total: directSales?.total || 0,
        orders_today: orders?.orders_today || 0,
        sales_week: (orders?.sales_week || 0) + (directSales?.week || 0),
        orders_week: orders?.orders_week || 0,
        sales_month: (orders?.sales_month || 0) + (directSales?.month || 0),
        orders_month: orders?.orders_month || 0,
        top_products: topProducts,
        review_count: reviews?.review_count || 0,
        average_rating: reviews?.average_rating || 0,
        site_views_today: siteVisits?.views_today || 0,
        site_unique_today: siteVisits?.unique_today || 0,
        site_unique_month: siteVisits?.unique_month || 0,
        site_unique_total: siteVisits?.unique_visitors || 0
      }
    });
  } catch (error) {
    return Response.json(
      { error: "No se pudieron cargar las estadísticas" },
      { status: 500 }
    );
  }
}
