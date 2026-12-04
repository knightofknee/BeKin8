# Tour pictures

The tutorial (components/tutorial/setupTour.tsx, `PIC`) shows captures of the real app, never drawn
mock-ups. Re-shoot a picture when its screen changes.

In use: `text_full.jpg` (step 4) and `posts.jpg` (step 5), both shown full width and scrollable.
The other steps are working demos (components/tutorial/TourDemos.tsx), so friends.jpg, times.jpg,
complaints.jpg and the cropped text.jpg are no longer referenced.

Setup: `node tools/seedDemoData.js`, then sign in as the demo viewer on the iPhone 16 Pro Max
simulator (dark theme). Set `DEV_TREAT_AS_NEW` in lib/devFresh.ts to false while shooting so the
tour does not start on reload.

| File | Screen | Crop (of the 1320x2868 capture) |
|---|---|---|
| friends.jpg | Home with friends' beacons lit (tiles showing RSVP / Going) | 1320x1927 from y=150 |
| times.jpg | A friend's beacon that asks for availability: the "When works for you" sheet with counts | 1320x1927, bottom of the screen |
| text.jpg | The web page a texted friend opens (headless Chrome, 500 wide, phone user agent) | top 1500x2190 |
| text_full.jpg | The same web page, FULL height (chat included) | see below |
| posts.jpg | Feed | 1320x1927 from y=190 |
| complaints.jpg | New Post with "Post as a complaint" on | 1320x1927 from y=640 |

Each crop is then resized to 1180 px on its long side and saved as JPEG at quality 72:

    xcrun simctl io <UDID> screenshot shot.png
    sips -c 1927 1320 --cropOffset <y> 0 shot.png --out crop.png
    sips -Z 1180 -s format jpeg -s formatOptions 72 crop.png --out assets/tour/<name>.jpg

`text_full.jpg` comes from the 1500x3000 full-page capture: the two lines naming a real person in
the going list were removed (rows 730-800 and 1846-1945 cut out, the page closed up), then 60 px
cropped off the left and right and 40 px off the top (the pink browser frame), resized to 1000 px
wide, JPEG quality 72. A sample name must never be Brian.
