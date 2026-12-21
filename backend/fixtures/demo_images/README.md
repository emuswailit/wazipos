# Demo photos (optional)

`python manage.py load_demo_data` gives every demo product, menu item and room a picture.

To use a real photo instead of the generated card, drop it here named after the item, in
lower case with dashes (`.jpg`, `.jpeg`, `.png` or `.webp`):

- products: `maize-flour-2kg.jpg`, `amoxicillin-500mg-capsules-x100.png`, `mens-slim-fit-chinos.jpg`
- menu items: `chicken-biryani.jpg`, `nyama-choma-500g.jpg`
- rooms (by type): `deluxe-room.jpg`, `suite-room.jpg`, `single-room.jpg`

Use photos you own or are licensed to use. Images are resized to at most 1000 px and saved as JPEG.
Menu items and rooms get their picture when the command first creates them. Products get one
whenever they have none, so to swap a product's picture, delete its image in the admin and run
the command again.

## Real Kenyan products

`fixtures/demo_kenya_products.json` adds about 300 real products sold in Kenya (about 120 made in
Kenya, barcodes starting 616) to the demo catalogue. They come from the open databases
[Open Food Facts](https://world.openfoodfacts.org), Open Beauty Facts and Open Products Facts:
data under the Open Database License (ODbL), photos under Creative Commons Attribution-ShareAlike
(CC BY-SA) by their contributors. Each product's description keeps its photo credit and source page.

The photos are not in the repo: `load_demo_data` downloads each one the first time into
`fixtures/demo_images/kenya/` (git-ignored) and reuses it after that. A photo of your own here
(named after the item) still wins. Prices in that file are approximate, for demos only.

Rebuild the file (needs internet, takes a few minutes because the databases limit searches):

    python scripts/build_kenya_products.py --limit 400

Leave the Kenyan products out of a load with `--no-kenya`.
