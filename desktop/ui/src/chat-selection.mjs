/** Keep a selected chat until both inventories have loaded and neither owns it. */
export function selectionExists(selected, cloudChats, localChats) {
  return selected === null || cloudChats === null || localChats === null
    || cloudChats.some((chat) => chat.id === selected)
    || localChats.some((chat) => chat.chatId === selected);
}
