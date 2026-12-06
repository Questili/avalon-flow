"""Write the invented PNG for the reserved simulator's native photo picker."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw

path = Path(sys.argv[1]) / "Ambermill-cover-swatch.png"
im = Image.new("RGB", (640, 480), "#f6ede1")
draw = ImageDraw.Draw(im)
draw.rectangle((80, 70, 560, 125), fill="#354963")
draw.rectangle((80, 180, 310, 380), fill="#bd784c")
draw.rectangle((330, 180, 560, 380), fill="#87a48d")
draw.text((90, 90), "AMBERMILL STUDIO   /   INVENTED PRINT SWATCH", fill="white")
with path.open("xb") as output:
    im.save(output, format="PNG")
print(path)
