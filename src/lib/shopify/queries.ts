const CATEGORY_METAFIELD = `
  key
  type
  value
  reference {
    ... on Metaobject {
      handle
      fields { key value }
    }
  }
  references(first: 20) {
    nodes {
      ... on Metaobject {
        handle
        fields { key value }
      }
    }
  }
`;

const PRODUCT_FIELDS = `
  id
  handle
  title
  description
  vendor
  productType
  tags
  season: metafield(namespace: "shopify", key: "season") { ${CATEGORY_METAFIELD} }
  occasion: metafield(namespace: "shopify", key: "occasion") { ${CATEGORY_METAFIELD} }
  targetGender: metafield(namespace: "shopify", key: "target-gender") { ${CATEGORY_METAFIELD} }
  featuredImage { url altText }
  images(first: 8) { nodes { url altText } }
  priceRange {
    minVariantPrice { amount currencyCode }
    maxVariantPrice { amount currencyCode }
  }
  variants(first: 30) {
    nodes {
      id
      title
      availableForSale
      quantityAvailable
      price { amount currencyCode }
      compareAtPrice { amount currencyCode }
      image { url altText }
    }
  }
`;

export const REVIEWS_QUERY = `
  query Reviews($type: String!, $first: Int!) {
    metaobjects(type: $type, first: $first) {
      nodes {
        handle
        updatedAt
        fields { key value }
      }
    }
  }
`;

export const TESTIMONIALS_QUERY = `
  query Testimonials($type: String!, $first: Int!) {
    metaobjects(type: $type, first: $first) {
      nodes {
        handle
        fields { key value }
      }
    }
  }
`;

export const NOTES_QUERY = `
  query Notes($type: String!, $first: Int!) {
    metaobjects(type: $type, first: $first) {
      nodes {
        handle
        fields {
          key
          value
          reference {
            ... on MediaImage {
              image { url }
            }
            ... on GenericFile {
              url
            }
          }
        }
      }
    }
  }
`;

export const COLLECTIONS_QUERY = `
  query Collections($first: Int!) {
    collections(first: $first, sortKey: TITLE) {
      nodes {
        handle
        title
        description
        image { url altText }
      }
    }
  }
`;

export const PRODUCTS_QUERY = `
  query Products($first: Int!, $after: String) {
    products(first: $first, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { ${PRODUCT_FIELDS} }
    }
  }
`;

export const PRODUCT_BY_HANDLE_QUERY = `
  query Product($handle: String!) {
    product(handle: $handle) { ${PRODUCT_FIELDS} }
  }
`;

export const SEARCH_QUERY = `
  query Search($query: String!) {
    search(query: $query, first: 50, types: PRODUCT) {
      edges {
        node {
          ... on Product { ${PRODUCT_FIELDS} }
        }
      }
    }
  }
`;

export const SUGGEST_QUERY = `
  query Suggest($query: String!, $first: Int!) {
    search(query: $query, first: $first, types: PRODUCT) {
      edges {
        node {
          ... on Product {
            handle
            title
            featuredImage { url }
          }
        }
      }
    }
  }
`;

export const SHOP_POLICIES_QUERY = `
  query ShopPolicies {
    shop {
      privacyPolicy { title handle body }
      refundPolicy { title handle body }
      shippingPolicy { title handle body }
      termsOfService { title handle body }
    }
  }
`;

export const CART_CREATE = `
  mutation CartCreate($lines: [CartLineInput!]) {
    cartCreate(input: { lines: $lines }) {
      cart { id checkoutUrl }
      userErrors { message }
    }
  }
`;

export const CART_LINES_ADD = `
  mutation CartLinesAdd($cartId: ID!, $lines: [CartLineInput!]!) {
    cartLinesAdd(cartId: $cartId, lines: $lines) {
      cart { id checkoutUrl }
      userErrors { message }
    }
  }
`;

export const CART_LINES_UPDATE = `
  mutation CartLinesUpdate($cartId: ID!, $lines: [CartLineUpdateInput!]!) {
    cartLinesUpdate(cartId: $cartId, lines: $lines) {
      cart { id checkoutUrl }
      userErrors { message }
    }
  }
`;

export const CART_LINES_REMOVE = `
  mutation CartLinesRemove($cartId: ID!, $lineIds: [ID!]!) {
    cartLinesRemove(cartId: $cartId, lineIds: $lineIds) {
      cart { id }
      userErrors { message }
    }
  }
`;

export const CART_DISCOUNT_CODES_UPDATE = `
  mutation CartDiscountCodesUpdate($cartId: ID!, $discountCodes: [String!]!) {
    cartDiscountCodesUpdate(cartId: $cartId, discountCodes: $discountCodes) {
      cart {
        id
        checkoutUrl
        discountCodes { code applicable }
        cost {
          subtotalAmount { amount currencyCode }
          totalAmount { amount currencyCode }
        }
        discountAllocations {
          discountedAmount { amount currencyCode }
        }
      }
      userErrors { field message }
    }
  }
`;

const CART_COST_FIELDS = `
  discountCodes { code applicable }
  cost {
    subtotalAmount { amount currencyCode }
    totalAmount { amount currencyCode }
  }
  discountAllocations {
    discountedAmount { amount currencyCode }
  }
`;

export const CART_QUERY = `
  query Cart($id: ID!) {
    cart(id: $id) {
      id
      checkoutUrl
      attributes { key value }
      ${CART_COST_FIELDS}
      lines(first: 250) {
        nodes {
          id
          quantity
          attributes { key value }
          merchandise {
            ... on ProductVariant {
              id
              title
              selectedOptions { name value }
              price { amount currencyCode }
              compareAtPrice { amount currencyCode }
              product { title handle vendor featuredImage { url } }
            }
          }
        }
      }
    }
  }
`;
