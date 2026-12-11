"""Locate the rendered Android 11 DocumentsUI Save button if its AX bounds are empty."""
from PIL import Image, ImageChops


def save_bounds(stream):
    image = Image.open(stream).convert('RGB')
    w, h = image.size
    # Android 11's stock light DocumentsUI bottom action. Require the filled
    # shape and its white label inside the verified system dialog.
    x0, y0 = w // 2, 4 * h // 5
    crop = image.crop((x0, y0, w, h))
    diff = ImageChops.difference(crop, Image.new('RGB', crop.size, (30,136,229)))
    red, green, blue = diff.split()
    mask = ImageChops.lighter(ImageChops.lighter(red, green), blue).point(lambda n: 255 if n <= 2 else 0)
    rect = mask.getbbox()
    if rect is None:
        return None
    l,t,r,b = rect
    width, height = r-l, b-t
    if not (0.12*w <= width <= 0.36*w and 0.018*h <= height <= 0.085*h):
        return None
    fill = mask.crop(rect).histogram()[255] / (width * height)
    ink = crop.crop((l+width//4, t+height//4, r-width//4, b-height//4))
    white = sum(1 for px in ink.getdata() if min(px) > 245)
    if not (0.65 <= fill <= 0.99 and white >= width//4):
        return None
    return (l+x0,t+y0,r+x0,b+y0)
