export async function onRequestGet({ env }) {
  try {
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
        ELSE 0 END), 0) AS confirmed_payments
      FROM orders
    `).first();

    const reviews = await env.DB.prepare(`
      SELECT COUNT(*) AS review_count,
             COALESCE(ROUND(AVG(rating), 1), 0) AS average_rating
      FROM reviews
    `).first();

    return Response.json({
      success: true,
      stats: {
        total_orders: orders?.total_orders || 0,
        pending_orders: orders?.pending_orders || 0,
        accepted_orders: orders?.accepted_orders || 0,
        delivered_orders: orders?.delivered_orders || 0,
        rejected_orders: orders?.rejected_orders || 0,
        delivered_sales: orders?.delivered_sales || 0,
        confirmed_payments: orders?.confirmed_payments || 0,
        review_count: reviews?.review_count || 0,
        average_rating: reviews?.average_rating || 0
      }
    });
  } catch (error) {
    return Response.json(
      { error: "No se pudieron cargar las estadísticas" },
      { status: 500 }
    );
  }
}
