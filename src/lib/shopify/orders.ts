import { adminFetch } from "./admin";
import { isWelcomeDiscount } from "./welcome-offer";

export type CustomerOrderSummary = {
  id: string;
  name: string;
  processedAt: string;
  financialStatus: string;
  fulfillmentStatus: string;
  total: { amount: string; currencyCode: string };
  itemCount: number;
};

/**
 * Orders for a customer email via Admin API.
 * Guest checkouts placed with the same email are returned here once Shopify
 * has the order on file (Customer Account usually links them after sign-in).
 */
export async function ordersForEmail(email: string): Promise<CustomerOrderSummary[]> {
  const normalized = email.trim().toLowerCase();
  if (!normalized.includes("@")) return [];

  const data = await adminFetch<{
    orders: {
      nodes: {
        id: string;
        name: string;
        processedAt: string;
        displayFinancialStatus: string | null;
        displayFulfillmentStatus: string | null;
        totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
        currentSubtotalLineItemsQuantity: number;
      }[];
    };
  }>(
    `query OrdersByEmail($query: String!) {
      orders(first: 25, query: $query, sortKey: PROCESSED_AT, reverse: true) {
        nodes {
          id
          name
          processedAt
          displayFinancialStatus
          displayFulfillmentStatus
          totalPriceSet { shopMoney { amount currencyCode } }
          currentSubtotalLineItemsQuantity
        }
      }
    }`,
    { query: `email:${normalized}` },
  );

  return (data?.orders.nodes ?? []).map((order) => ({
    id: order.id,
    name: order.name,
    processedAt: order.processedAt,
    financialStatus: order.displayFinancialStatus || "UNKNOWN",
    fulfillmentStatus: order.displayFulfillmentStatus || "UNFULFILLED",
    total: order.totalPriceSet.shopMoney,
    itemCount: order.currentSubtotalLineItemsQuantity,
  }));
}

type WelcomeOrderPage = {
  orders: {
    nodes: { confirmed: boolean; test: boolean; discountCodes: string[] }[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
};

export async function hasRedeemedWelcomeOffer(email: string, shopifySub: string | null) {
  const normalized = email.trim().toLowerCase().replace(/[\\"]/g, "\\$&");
  const customerId = /^gid:\/\/shopify\/Customer\/(\d+)$/.exec(shopifySub ?? "")?.[1];
  const query = customerId ? `(email:"${normalized}" OR customer_id:${customerId})` : `email:"${normalized}"`;
  let cursor: string | null = null;
  do {
    const data: WelcomeOrderPage | null = await adminFetch<WelcomeOrderPage>(
      `query WelcomeOrderHistory($query: String!, $cursor: String) {
        orders(first: 100, after: $cursor, query: $query) {
          nodes { confirmed test discountCodes }
          pageInfo { hasNextPage endCursor }
        }
      }`,
      { query, cursor },
    );
    if (!data?.orders) throw new Error("Shopify order history unavailable");
    if (data.orders.nodes.some((order) =>
      order.confirmed && !order.test && order.discountCodes.some(isWelcomeDiscount),
    )) return true;
    cursor = data.orders.pageInfo.hasNextPage ? data.orders.pageInfo.endCursor : null;
  } while (cursor);
  return false;
}
