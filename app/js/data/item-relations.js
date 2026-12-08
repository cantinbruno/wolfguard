'use strict';

function itemLinkIds(item) {
  return [...new Set((Array.isArray(item?.linkedItemIds) ? item.linkedItemIds : []).filter(id => typeof id === 'string' && id !== item.id))]
}
