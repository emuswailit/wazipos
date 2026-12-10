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
