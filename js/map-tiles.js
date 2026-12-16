// Request only the visible map area. Browser caching follows the tile server headers.
// https://operations.osmfoundation.org/policies/tiles/
function siteMapTiles() {
  return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    updateWhenIdle: true,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
  });
}
