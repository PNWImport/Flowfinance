/**
 * What Quick add knows before it has seen anything of yours: which category a shop, a service or a thing belongs to.
 * It is only a first guess. How you filed a shop before always comes first, and the card shows every guess.
 *
 * Most shops were picked with name-suggestion-index, OpenStreetMap's list of brands by type and country (BSD-3-Clause,
 * see vendor/README.md): those with the most places in the United States. Services without shops were added by hand.
 *
 * Each group: category names, best first (the first one the user already has is used), then
 *   things: what was bought, in the singular;
 *   foods:  the same, but a place named after one is a restaurant: "on chicken" and "at Bush's Chicken";
 *   shops:  names that mean only the shop, wherever they stand;
 *   words:  shops named like an ordinary word, a place or a person, and words that say little. They count only at the
 *           start of a name, and only when nothing else in it is known: "Gap" is a shop, "gap insurance" is not.
 */
export const GROUPS = [
  {
    names: ['Groceries', 'Food', 'Supermarket'],
    things: `groceries|grocery|grocery store|supermarket|food|farmers market|meat|deli meat|fruit|vegetable|
      veggies|produce|snack|candy|chocolate|soda|bottled water|energy drink|spice|frozen food|lunch meat|
      hamburger meat|meal kit|liquor store|baking supplies|bottle of wine|case of wine|pack of beer|
      case of beer|12 pack|whiskey|vodka|tequila|liquor|alcohol|booze|gum|market|mart|mini mart|
      convenience store|corner store|bodega|butcher|6 pack`,
    foods: `milk|egg|bread|butter|cheese|yogurt|cereal|oatmeal|rice|pasta|flour|sugar|chicken|beef|
      ground beef|pork|ham|bacon|sausage|salmon|shrimp|seafood|banana|orange|grape|strawberry|blueberry|
      raspberry|berry|melon|watermelon|lemon|lime juice|avocado|tomato|potato|onion|garlic|lettuce|
      spinach|broccoli|carrot|cucumber|mushroom|corn|beans|tofu|chips|cookie|cracker|popcorn|nuts|almond|
      granola bar|protein bar|juice|orange juice|ground coffee|coffee beans|coffee pods|tea bags|olive oil|
      cooking oil|ketchup|honey|peanut butter|jam|syrup|soup|frozen pizza|fish|turkey|tuna|crab|salsa|
      hummus|tortilla|waffles|cake|pie|birthday cake|kombucha|taco shell|pasta shell|apples`,
    shops: `7-Eleven|Aldi|Lidl|Kroger|Publix|Safeway|Albertsons|Costco|Sam's Club|BJ's Wholesale|Whole Foods|
      Trader Joe's|Food Lion|Grocery Outlet|Giant Eagle|Giant Food|Save A Lot|H-E-B|Meijer|Stop & Shop|
      Sprouts|Hy-Vee|Harris Teeter|Piggly Wiggly|Price Chopper|ShopRite|Winn-Dixie|Ralphs|Jewel-Osco|
      Hannaford|Fred Meyer|King Soopers|Market Basket|Brookshire's|Wegmans|Ingles|Fresh Market|WinCo|Vons|
      Weis Markets|Food 4 Less|Food City|Schnucks|Smart & Final|Stater Bros|Cub Foods|Pick 'n Save|
      Natural Grocers|City Market|Fareway|QFC|Raley's|Lowes Foods|Super 1 Foods|H Mart|99 Ranch|Amazon Fresh|
      Amazon Go|Bashas'|Big Y|Cardenas|El Super|Northgate Market|Vallarta Supermarket|Dierbergs|Dillons|
      Erewhon|Family Fare|IGA|Foodland|Festival Foods|Gristedes|Key Food|C-Town|Western Beef|Fry's Food|
      Mariano's|New Seasons|Rouses|Save Mart|Stew Leonard's|United Supermarkets|Uwajimaya|Woodman's|Gelson's|
      Bristol Farms|Nugget Market|Redner's|Rosauers|Lunds & Byerlys|Star Market|Central Market|Fiesta Mart|
      Food Bazaar|Fairway Market|Eataly|Walmart Neighborhood Market|Instacart|FreshDirect|Thrive Market|
      Misfits Market|Imperfect Foods|Gopuff|Shipt|ButcherBox|Omaha Steaks|HelloFresh|Blue Apron|Home Chef|
      EveryPlate|Green Chef|Hungryroot|Daily Harvest|CookUnity|Total Wine|BevMo|Binny's|ABC Fine Wine|Tesco|
      Sainsbury's|Asda|Morrisons|Waitrose|Loblaws|Sobeys|No Frills|Woolworths|Coles|Acme Markets|
      Albertsons Market|Berkot's Super Foods|Boar's Head|Brookshire Brothers|Cermak Fresh Market|Coborn's|
      D'Agostino|D&W Fresh Market|Earth Fare|Fine Wine & Good Spirits|Harmons|Kowalski's|Lassens|Pavilions|
      PCC Community Markets|Piggly Wiggly Express|Randalls|Ridley's|Super H Mart|Zabar's`,
    words: `Acme|Giant|Lucky|Tops|Shaw's|Smith's|Fry's|Weis|Factor`,
  },
  {
    names: ['Dining', 'Dining out', 'Restaurants', 'Eating out', 'Food'],
    things: `restaurant|diner|bakery|lunch|dinner|breakfast|brunch|supper|pizza|takeout|eating out|dining out|
      fast food|food truck|food court|drive thru|coffee|iced coffee|latte|espresso|cappuccino|cold brew|
      cafe|burger|cheeseburger|fries|sandwich|burrito|burrito bowl|taco|nachos|quesadilla|enchilada|sushi|
      ramen|noodles|pho|dumpling|curry|falafel|gyro|kebab|chicken wings|wings|fried chicken|fish and chips|
      hot dog|corn dog|bbq|barbecue|steak|steak dinner|steakhouse|buffet|salad bar|drink|beer|wine|
      cocktail|margarita|bar|pub|brewery|winery|happy hour|smoothie|milkshake|boba|bubble tea|donut|
      doughnut|bagel|muffin|croissant|cupcake|ice cream|frozen yogurt|gelato|dessert|appetizer|
      bar and grill|grill|grille|trattoria|pizzeria|bistro|cantina|taqueria|tavern|taproom|brewing|eatery|
      cafeteria|deli|creamery|roasters|hibachi|tea house|juice bar|beer garden|snack bar|wine bar|
      chinese food|mexican food|thai food|indian food|italian food|japanese food|korean food|greek food|
      vietnamese food|street food|food delivery|drinks|round of drinks|bar tab|waiter|waitress|bartender|
      salad|lobster|pad thai|chai|footlong|fondue|pancakes|cheesesteak|hoagie|drive through|ale house|
      chophouse|pancake house|crab house|fish house|oyster bar|brewhouse|roadhouse|gastropub`,
    shops: `McDonald's|Subway|Starbucks|Burger King|KFC|Kentucky Fried Chicken|Pizza Hut|Taco Bell|Wendy's|
      Tim Hortons|Dairy Queen|Arby's|Domino's|Sonic Drive-In|Chipotle|Little Caesars|Chick-fil-A|Papa John's|
      Panera|Jack in the Box|Popeyes|Jimmy John's|Panda Express|IHOP|Denny's|Waffle House|Chili's|Hardee's|
      A&W|Jollibee|Five Guys|Applebee's|Carl's Jr|Baskin-Robbins|Whataburger|Buffalo Wild Wings|Culver's|
      Olive Garden|Outback|Red Lobster|Papa Murphy's|Cracker Barrel|Jersey Mike's|Firehouse Subs|Quiznos|
      Zaxby's|Red Robin|Church's Chicken|Cold Stone|Ruby Tuesday|Qdoba|Long John Silver's|Bob Evans|
      Texas Roadhouse|Del Taco|Bojangles|LongHorn|In-N-Out|Pret A Manger|Golden Corral|Krispy Kreme|
      Noodles & Company|Moe's Southwest Grill|Hooters|El Pollo Loco|Einstein Bros|Boston Market|Coffee Bean|
      Schlotzsky's|White Castle|Caribou Coffee|Peet's|Taco John's|Taco Time|Potbelly|Dutch Bros|Smoothie King|
      Round Table Pizza|Captain D's|Auntie Anne's|Steak 'n Shake|Raising Cane's|Smashburger|MOD Pizza|
      Tropical Smoothie|Village Inn|P.F. Chang's|McAlister's|Cinnabon|Freddy's|Cheesecake Factory|Braum's|
      Logan's Roadhouse|Wingstop|California Pizza Kitchen|Fazoli's|Menchie's|Chicken Express|Carrabba's|
      Jason's Deli|Which Wich|Wienerschnitzel|Bruegger's|Rally's|Hard Rock Cafe|Friendly's|Ben & Jerry's|
      Sbarro|Blaze Pizza|Mellow Mushroom|O'Charley's|Shake Shack|Dickey's|Sizzler|Pizza Ranch|sweetFrog|
      Bonefish Grill|BJ's Restaurant|Shakey's|Häagen-Dazs|Taco Cabana|First Watch|Big Boy|Pei Wei|Jet's Pizza|
      Cheddar's|Famous Dave's|Huddle House|On the Border|Fuddruckers|Taco Bueno|Skyline Chili|Baja Fresh|
      Shari's|Hungry Howie's|Johnny Rockets|Togo's|Dunkin|Dunkin Donuts|Crumbl|Insomnia Cookies|Sweetgreen|
      Portillo's|Jamba|Nothing Bundt Cakes|Maggiano's|Benihana|Ruth's Chris|Capital Grille|Fogo de Chao|
      Yard House|Twin Peaks|TGI Fridays|Bahama Breeze|Chuy's|Rubio's|Habit Burger|Fatburger|Cafe Rio|
      Pollo Tropical|Slim Chickens|Dave's Hot Chicken|Bonchon|Marco's Pizza|Cicis|Peter Piper Pizza|Giordano's|
      Nando's|Uber Eats|DoorDash|Grubhub|Postmates|Greggs|Wagamama|Costa Coffee|7 Brew|Blue Bottle|
      Playa Bowls|Chopt|Another Broken Egg|Bubba's 33|Miller's Ale House|Cooper's Hawk|Seasons 52|Saltgrass|
      Pappadeaux|Marie Callender's|Black Bear Diner|Torchy's|Lazy Dog|Dog Haus`,
    words: `Checkers|Perkins|Sonic|Cava|Rita's|Seamless|Cook Out`,
  },
  {
    names: ['Gas', 'Fuel', 'Transportation', 'Transport', 'Auto', 'Car'],
    things: `gas|gas station|gasoline|fuel|petrol|diesel|filled up|fill up|tank of gas|ev charging|
      charging station|supercharger`,
    shops: `Shell|Chevron|BP|Exxon|ExxonMobil|Mobil|Sunoco|Texaco|Valero|Citgo|76|Arco|Phillips 66|Conoco|
      Casey's|Sheetz|QuikTrip|Murphy USA|Costco Gas|Kwik Trip|Wawa|Cenex|RaceTrac|Kum & Go|Pilot Flying J|
      Flying J|Cumberland Farms|Maverik|Royal Farms|Turkey Hill|Love's Travel Stop|GetGo|Stewart's Shops|
      Kangaroo Express|Thorntons|Diamond Shamrock|Tesoro|Kwik Fill|USA Gasoline|Amoco|ampm|Buc-ee's|Circle K|
      CEFCO|Enmarket|Family Express|GoMart|Kwik Star|Mapco|QuickChek|Quik Stop|RaceWay|Road Ranger|Rutter's|
      TravelCenters|Weigel's|Allsup's|Plaid Pantry|ExtraMile|Rotten Robbie|ChargePoint|Electrify America|EVgo|
      Tesla Supercharger|Blink Charging|Esso|Petro-Canada|Alltown|Applegreen|Astro Gas|Byrne Dairy|
      Convenient Food Mart|Costco Gasoline|Dari Mart|Dash In|Duck Thru|EV Connect|Fas Mart|Fastrac|Haffner's|
      High's|Holiday Oil|Holiday Stationstore|Huck's|IONNA|Jacksons Food Store|Kwik Shop|Loaf N Jug|
      Murphy Express|Nouria|On the Run|Qik n EZ|Rivian Adventure Network|Space Age Fuel|Spinx|Terrible's|
      United Dairy Farmers|Wesco|Xtra Fuels|Yesway`,
    words: `Marathon|Speedway|Gulf|Irving|Pilot|Sinclair|Hess|Love's|Stripes`,
  },
  {
    names: ['Transportation', 'Transport', 'Travel'],
    things: `taxi|cab|bus|bus fare|bus pass|train|train ticket|metro|metro card|subway fare|subway ride|
      subway ticket|subway pass|subway card|light rail|transit pass|parking|parking meter|parking garage|toll|
      toll road|ferry|rideshare|scooter rental|bike rental|speeding ticket|parking ticket|traffic ticket|
      bus ticket|ferry ticket|cab ride|taxi ride|cab fare|taxi fare|train fare|valet|cable car|bike share`,
    shops: `Uber|Lyft|Waymo|Caltrain|WMATA|SEPTA|NJ Transit|Long Island Rail Road|Metro-North|MBTA|TriMet|
      Sound Transit|Metrolink|Brightline|Clipper card|E-ZPass|FasTrak|SunPass|TxTag|Peach Pass|I-PASS|
      TollTag|ParkMobile|PayByPhone|SpotHero|ParkWhiz|LAZ Parking|Ace Parking|Diamond Parking|Citi Bike|
      Divvy|Bluebikes|Capital Bikeshare|Bay Wheels|Zipcar|BCycle|BikeNHV|Bublr Bikes|Indego|MoGo|POGOH|
      Relay Bike Share|EZTag|King County Metro|Metra|FlashParking|ParkChirp|Impark|Premium Parking|
      The Parking Spot`,
    words: `MTA|BART`,
  },
  {
    names: ['Auto', 'Car', 'Transportation', 'Transport'],
    things: `oil change|tire|car wash|mechanic|car repair|auto repair|auto parts|auto shop|body shop|brakes|
      brake pads|car battery|windshield|windshield wipers|transmission|wheel alignment|tire rotation|motor oil|
      spark plug|tow truck|towing|car payment|car loan|car registration|vehicle registration|smog check|
      emissions test|car inspection|car detailing|drivers license|license plate|timing belt|seat covers|
      jumper cables|car insurance deductible|motorcycle|car washed|auto|motors|collision|car dealer|
      dealership|auto body|new car|used car|second car|new truck|used truck`,
    shops: `AutoZone|O'Reilly|Advance Auto|NAPA Auto Parts|Jiffy Lube|Firestone|Discount Tire|America's Tire|
      Valvoline|Pep Boys|Les Schwab|Goodyear|Express Oil|Meineke|Big O Tires|Grease Monkey|Tires Plus|
      Carquest|Brakes Plus|Monro|Safelite|AAMCO|Belle Tire|Caliber Collision|Car-X|Carstar|Crash Champions|
      Gerber Collision|MAACO|Mavis Tire|Mister Car Wash|Mr Tire|Oil Changers|Quick Quack|Take 5 Oil Change|
      Town Fair Tire|Tire Kingdom|Tire Rack|RockAuto|CarMax|Carvana|AutoNation|Harley-Davidson|Autobell|
      Delta Sonic|YourMechanic|DMV|AAA|Toyota|Honda|Chevrolet|Nissan|Hyundai|Subaru|Mazda|Volkswagen|
      Mercedes-Benz|Tesla|Acura|Audi|Auto Value|Big Brand Tire|BMW|Brown Bear Car Wash|Buick|
      Bumper to Bumper|Cadillac|Caliber Car Wash|Christian Brothers Automotive|Chrysler|Classic Collision|
      Commercial Tire|Dunn Tire|GMC|Infiniti|Interstate Batteries|Jeep|KOI Auto Parts|Lexus|LINE-X|Mercedes|
      Mitsubishi|ModWash|NTB|Porsche|Precision Tune|Service King|Speedy Glass|Strickland Brothers|
      Sullivan Tire|Super Star Car Wash|Tint World|Tommy's Express|Volvo|VW|Zips Car Wash|National Tire`,
    words: `NAPA|Midas|Ford|Kia|Take 5|Car|Truck`,
  },
  {
    names: ['Home improvement', 'Home', 'House', 'Household'],
    things: `hardware|hardware store|lumber|plywood|drywall|concrete|paint|paint brush|paint roller|tools|
      power tool|drill|hammer|screw|screwdriver|wrench|ladder|flooring|tile|insulation|faucet|
      light fixture|ceiling fan|smoke detector|mulch|soil|potting soil|fertilizer|grass seed|plants|garden|
      garden hose|garden center|lawn mower|leaf blower|rake|shovel|fence|deck|roof|roofing|gutter|plumber|
      plumbing|electrician|handyman|contractor|home repair|renovation|remodel|landscaping|landscaper|
      lawn care|lawn service|yard work|pest control|exterminator|door hinge|doorknob|nails and screws|
      extension cord|christmas lights`,
    shops: `Home Depot|Lowe's|Sherwin-Williams|Ace Hardware|Tractor Supply|Harbor Freight|Menards|Benjamin Moore|
      True Value|84 Lumber|Fastenal|ABC Supply|Atwoods|Aubuchon|Blain's Farm & Fleet|Farm & Fleet|Fleet Farm|
      Floor & Decor|Grainger|LL Flooring|Lumber Liquidators|McCoy's|Northern Tool|Orchard Supply|Rural King|
      Bomgaars|Runnings|Do it Best|Dunn-Edwards|Kelly-Moore|PPG Paints|Tile Shop|Carpet One|Empire Today|
      Sutherlands|Southern States|SiteOne|Mr Rooter|Roto-Rooter|TruGreen|Angi|Thumbtack|TaskRabbit|
      HomeAdvisor|Terminix|Orkin|Sunbelt Rentals|United Rentals|Rockler|Woodcraft|Screwfix|Wickes|B&Q|
      Homebase|Toolstation|Canadian Tire|Bunnings|American Roofing Supply|Armstrong Garden|Big R|Blinds to Go|
      Builders FirstSource|C-A-L Ranch|City Mill|CountryMax|Graybar|Home Outlet|John Deere|Johnstone Supply|
      Marvin's Building Materials|Miller Paint|Outdoor Supply Hardware|Parr Lumber|Rodda Paint|RP Lumber|
      Shade Store|Theisen's|Tuff Shed|Wilco`,
    words: `Ferguson|Pella`,
  },
  {
    names: ['Household', 'Home', 'House', 'Shopping'],
    things: `furniture|couch|sofa|mattress|bed frame|bedding|bed sheets|pillow|blanket|comforter|towel|curtain|
      rug|lamp|light bulb|desk|dresser|bookshelf|bookcase|office chair|dining table|coffee table|mirror|
      vacuum|vacuum cleaner|cleaning supplies|house cleaner|house cleaning|cleaning service|maid|laundry|
      laundromat|dry cleaning|dry cleaner|detergent|laundry detergent|dish soap|dishes|cookware|silverware|
      paper towel|toilet paper|trash bag|garbage bag|sponge|storage bin|storage unit|home goods|home decor|
      kitchen supplies|appliance|refrigerator|fridge|dishwasher|washer|dryer|washing machine|microwave|
      toaster|blender|air fryer|coffee maker|air conditioner|space heater|candle|picture frame|
      drinking glasses|wine glasses|battery|batteries|movers|moving truck|gas grill|gas stove|oven|stove|
      bar stool|chair|shelves|patio furniture|charcoal|cutting board|knife set|cleaners|self storage|storage`,
    shops: `IKEA|Mattress Firm|Public Storage|Extra Space Storage|CubeSmart|Life Storage|U-Haul|Rent-A-Center|
      Ashley Furniture|Ashley HomeStore|La-Z-Boy|Sleep Number|World Market|HomeSense|Ethan Allen|Kirkland's|
      Williams-Sonoma|Container Store|Pottery Barn|West Elm|Crate & Barrel|CB2|Restoration Hardware|Wayfair|
      Overstock|Havertys|Rooms To Go|Raymour & Flanigan|Bob's Discount Furniture|American Signature|
      Value City Furniture|Living Spaces|Mor Furniture|Arhaus|Bassett Furniture|Lovesac|Tempur-Pedic|Saatva|
      Mattress Warehouse|Tuesday Morning|Bed Bath & Beyond|Yankee Candle|Lamps Plus|Big Lots|Pier 1|
      Merry Maids|Molly Maid|Servpro|Stanley Steemer|Martinizing|Tide Cleaners|Sur La Table|Le Creuset|
      KitchenAid|Whirlpool|Dyson|Ruggable|Ballard Designs|Grove Collaborative|Two Men and a Truck|
      1-800-GOT-JUNK|Dunelm|Badcock Home Furniture|Belfor|Cabinets To Go|California Closets|CD One Price|
      College Hunks|Compass Self Storage|Cort Furniture|Design Within Reach|DryClean USA|Farmers Home Furniture|
      Herman Miller|Jerome's Furniture|Mattress Depot|Metro Mattress|Original Mattress Factory|PODS|
      Prime Storage|SecurCare|ServiceMaster|Sleep Outfitters|StorageMart|The Maids|ZIPS Cleaners|Paper Store`,
    words: `Casper|Aaron's|At Home`,
  },
  {
    names: ['Housing', 'Rent', 'Mortgage', 'Home'],
    things: `rent|mortgage|landlord|hoa|hoa fee|hoa dues|condo fee|security deposit|apartment`,
    shops: `Rocket Mortgage|Quicken Loans|Mr Cooper|loanDepot|Freedom Mortgage|PennyMac|Newrez|Shellpoint|Greystar|
      Equity Residential|AvalonBay|Invitation Homes|American Homes 4 Rent|RentCafe|AppFolio`,
  },
  {
    names: ['Utilities', 'Bills'],
    things: `utility|utility bill|electric|electric bill|electricity|power bill|water bill|gas bill|heating bill|
      heating oil|sewer|sewer bill|internet|internet bill|wifi|phone bill|phone plan|cell phone|
      cell phone bill|cable bill|cable tv|trash|trash pickup|garbage|garbage bill|phone|hydro bill|wireless|
      energy|power company|water company|water department|propane`,
    shops: `Verizon|AT&T|T-Mobile|Xfinity|Comcast|Spectrum Internet|Spectrum Mobile|Cox Communications|Mediacom|
      Google Fiber|CenturyLink|Quantum Fiber|Windstream|EarthLink|HughesNet|Viasat|Starlink|Sparklight|
      Breezeline|Ziply|Metronet|Suddenlink|DirecTV|Dish Network|Frontier Communications|Boost Mobile|
      Cricket Wireless|MetroPCS|Mint Mobile|US Cellular|Consumer Cellular|Straight Talk|TracFone|Google Fi|
      Vonage|Ooma|ADT|SimpliSafe|Vivint|PG&E|Pacific Gas and Electric|Southern California Edison|SoCal Edison|
      SDG&E|SoCalGas|Duke Energy|Con Edison|ConEd|ComEd|Xcel Energy|Dominion Energy|National Grid|
      Florida Power & Light|FPL|Georgia Power|Alabama Power|Entergy|DTE Energy|Consumers Energy|Ameren|
      American Electric Power|FirstEnergy|PSE&G|PECO|Pepco|Eversource|CenterPoint Energy|CPS Energy|
      Austin Energy|LADWP|SMUD|Puget Sound Energy|Portland General|Pacific Power|Rocky Mountain Power|
      Idaho Power|NV Energy|Salt River Project|Evergy|MidAmerican Energy|We Energies|NIPSCO|Oncor|TXU|
      Reliant Energy|Green Mountain Energy|Direct Energy|Tampa Electric|Atmos Energy|Spire Energy|Nicor|
      NW Natural|Peoples Gas|Washington Gas|Columbia Gas|Southwest Gas|AmeriGas|Suburban Propane|Ferrellgas|
      American Water|Waste Management|Republic Services|Waste Connections`,
    words: `Spectrum|Cricket|Optimum|Cox`,
  },
  {
    names: ['Subscriptions', 'Entertainment'],
    things: `subscription|streaming service|cloud storage|vpn|membership|newspaper`,
    shops: `Netflix|Spotify|Hulu|Disney Plus|HBO|HBO Max|Paramount Plus|Peacock TV|Apple TV|Apple Music|Apple One|
      Apple Arcade|iCloud|Amazon Prime|Prime Video|Amazon Music|YouTube Premium|YouTube TV|YouTube Music|ESPN|
      Sling TV|Fubo|Philo|Discovery Plus|Starz|Showtime|AMC Plus|Crunchyroll|BritBox|MUBI|CuriosityStream|
      Shudder|Deezer|Pandora Radio|SiriusXM|Audible|Kindle Unlimited|Scribd|Blinkist|Patreon|Substack|
      OnlyFans|Twitch|Microsoft 365|Office 365|Google One|Google Workspace|Dropbox|Adobe|Creative Cloud|
      Photoshop|Canva|Figma|Evernote|Grammarly|ChatGPT|OpenAI|GitHub|LinkedIn|1Password|LastPass|NordVPN|
      ExpressVPN|Surfshark|McAfee|Duolingo|Babbel|Rosetta Stone|MasterClass|Skillshare|Headspace|Noom|
      WeightWatchers|MyFitnessPal|Strava|Tinder|eHarmony|OkCupid|New York Times|Washington Post|
      Wall Street Journal|WSJ|Xbox Game Pass|Game Pass|PlayStation Plus|Nintendo Switch Online|Birchbox|
      FabFitFun|Dollar Shave Club|QuickBooks|Quicken|YNAB|Rocket Money|LifeLock|Ancestry|Squarespace|GoDaddy`,
    words: `Peacock|Calm|Hinge|Bumble|Notion|Slack|Zoom|Discord|Tidal|Medium`,
  },
  {
    names: ['Health', 'Medical', 'Healthcare', 'Pharmacy'],
    things: `doctor|doctors visit|dentist|dental|orthodontist|braces|pharmacy|drugstore|prescription|medicine|
      medication|meds|copay|hospital|hospital bill|medical bill|emergency room|urgent care|checkup|
      physical therapy|therapy|therapist|counseling|counselor|psychiatrist|chiropractor|dermatologist|
      pediatrician|optometrist|eye exam|eye doctor|glasses|contact lenses|lab work|blood test|x ray|surgery|
      vaccine|flu shot|vitamin|supplement|first aid kit|bandage|band aid|tylenol|advil|ibuprofen|
      allergy medicine|cold medicine|cough drops|hearing aid|ambulance|cat scan|ct scan|mri|hospital stay|
      doctors appointment|dental work|root canal|teeth cleaning|dental cleaning|ekg|ultrasound|colonoscopy|
      mammogram|physical exam|crutches|clinic|medical|medical center|orthodontics|dermatology|eye care|
      vision center|health center|optical`,
    shops: `CVS|Walgreens|Rite Aid|GNC|Vitamin Shoppe|LensCrafters|Aspen Dental|Pearle Vision|Visionworks|
      America's Best|Duane Reade|Miracle-Ear|Kinney Drugs|Bartell Drugs|Warby Parker|Zenni|1-800 Contacts|
      Eyemart Express|MyEyeDr|Target Optical|Quest Diagnostics|LabCorp|MinuteClinic|CityMD|Concentra|
      MedExpress|One Medical|Kaiser Permanente|Mayo Clinic|Cleveland Clinic|Planned Parenthood|Teladoc|
      BetterHelp|Talkspace|GoodRx|Express Scripts|PillPack|ATI Physical Therapy|Athletico|Gentle Dental|
      Western Dental|Invisalign|Beltone|Vitamin World|iHerb|Health Mart|Good Neighbor Pharmacy|Medicine Shoppe|
      Specsavers|Superdrug|Shoppers Drug Mart|AFC Urgent Care|Bright Now Dental|Carbon Health|CareNow|
      Clarkson Eyecare|Comfort Dental|Costco Optical|Costco Pharmacy|DentalWorks|Discount Drug Mart|FastMed|
      GoHealth|HearUSA|Kroger Pharmacy|LasikPlus|Little Clinic|Longs Drugs|MD Now|Medicap Pharmacy|NextCare|
      Northwestern Medicine|NVISION|Patient First|Pharmaca|Sentara|Site for Sore Eyes|Stanton Optical|
      Sutter Health|SVS Vision|TLC Laser|Vision Source|Walmart Pharmacy|Walmart Vision`,
  },
  {
    names: ['Fitness', 'Gym', 'Health'],
    things: `gym|gym membership|yoga|yoga class|pilates|pilates class|personal trainer|fitness class|spin class|
      dance class|boxing class|karate|martial arts|climbing gym|swim lesson|tennis lesson|swim class|
      swimming lesson|swimming class|gym class|gym bag|fitness|fitness center|athletic club|health club|
      swim school|swimming school`,
    shops: `Planet Fitness|Anytime Fitness|YMCA|LA Fitness|Snap Fitness|Gold's Gym|24 Hour Fitness|Orangetheory|
      Retro Fitness|Crunch Fitness|Lifetime Fitness|Pure Barre|9Round|Barre3|Barry's Bootcamp|Blink Fitness|
      Burn Boot Camp|Club Pilates|CorePower|CrossFit|CycleBar|EoS Fitness|Equinox|Esporta|F45|Hotworx|
      Jazzercise|Powerhouse Gym|SoulCycle|Solidcore|StretchLab|Title Boxing|UFC Gym|VASA Fitness|World Gym|
      YouFit|Peloton|ClassPass|Goldfish Swim School|Arthur Murray|Aqua-Tots|Bar Method|Bear Paddle|
      Big Blue Swim School|Blast Fitness|British Swim School|Chuze Fitness|Club Fitness|Edge Fitness|
      Exercise Coach|Fitness 19|Fitness Together|Foss Swim School|Fred Astaire Dance|iLoveKickboxing|KidStrong|
      Picklr|Premier Martial Arts|SafeSplash|Starting Strength|Stretch Zone|United Taekwondo|VillaSport|
      Workout Anytime`,
    words: `Curves|Crunch|Life Time`,
  },
  {
    names: ['Pets', 'Pet care'],
    things: `vet|vet bill|veterinarian|dog|cat|puppy|kitten|dog food|cat food|pet food|pet store|pet supplies|
      dog treat|dog toy|cat toy|cat litter|leash|groomer|dog grooming|pet grooming|dog walker|dog sitter|
      pet sitter|kennel|dog boarding|fish tank|flea medicine|bird seed|bird food|fish food|dog collar|
      dog bed|pet insurance|veterinary|animal hospital|pet|pet hospital`,
    shops: `PetSmart|Petco|Chewy|Pet Valu|Pet Supplies Plus|Banfield|VCA Animal Hospital|Wild Birds Unlimited|
      Pet Supermarket|BluePearl|Dogtopia|Mud Bay|Pet Food Express|Petland|Camp Bow Wow|BarkBox|Farmer's Dog|
      Nom Nom|Trupanion|Healthy Paws|Hollywood Feed|PetMeds|Pets at Home|Allivet|EarthWise Pet|Embrace Pet|
      Hounds Town|Kahoots|K9 Resorts|PetPeople|Petsense|PetSuites|Pet Planet|Thrive Pet|VetIQ|WellHaven|
      Woof Gang`,
    words: `Rover`,
  },
  {
    names: ['Personal care', 'Health'],
    things: `haircut|hairdresser|hair salon|hair color|barber|barbershop|salon|nails|nail salon|manicure|pedicure|
      makeup|cosmetics|massage|spa|spa day|facial|waxing|eyebrow wax|lash extensions|tanning|tattoo|
      shampoo|conditioner|body wash|soap|hand soap|deodorant|toothpaste|toothbrush|razor|shaving cream|
      lotion|sunscreen|perfume|cologne|skincare|hair dryer|tampons|bar of soap|mouthwash|dental floss|
      hairbrush|nail polish|lip balm|hair product|hair|beauty|beauty supply|eyebrow threading`,
    shops: `Great Clips|Supercuts|Sephora|Sport Clips|Bath & Body Works|Ulta|Massage Envy|Hair Cuttery|L'Occitane|
      Fantastic Sams|Toni & Guy|MAC Cosmetics|European Wax Center|Cost Cutters|Palm Beach Tan|Sally Beauty|
      Kiehl's|Amazing Lash|bluemercury|Drybar|Elements Massage|Hand & Stone|Floyd's Barbershop|SmartStyle|
      Sola Salons|Sun Tan City|Waxing the City|Milan Laser|LaserAway|Merle Norman|Mary Kay|Clinique|Glossier|
      Fenty Beauty|Madison Reed|Massage Heights|Aveda|Perfumania|bareMinerals|Benefit Cosmetics|Bobbi Brown|
      CosmoProf|DaVi Nails|Deka Lash|First Choice Haircutters|Holiday Hair|Jo Malone|Lash Lounge|Mastercuts|
      NYX|Perfect Look|Planet Beach|QB House|Regal Nails|Removery|Restore Hyper Wellness|Rudy's Barbershop|
      SalonCentric|Seva Beauty|Shiseido|Skin Laundry|Tan Republic|Yves Rocher`,
    words: `Lush|Regis`,
  },
  {
    names: ['Clothing', 'Clothes', 'Apparel', 'Shopping'],
    things: `clothes|clothing|shirt|t shirt|jacket|coat|raincoat|jeans|pants|shorts|dress|skirt|sweater|hoodie|
      sweatshirt|sweatpants|leggings|socks|underwear|bra|boots|shoe|sneaker|sandals|heels|flip flops|hat|
      gloves|scarf|belt|suit|tuxedo|swimsuit|bikini|pajamas|uniform|scrubs|costume|purse|handbag|wallet|
      sunglasses|jewelry|necklace|earrings|bracelet|wedding ring|engagement ring|apparel|boutique|jeweler`,
    shops: `Old Navy|H&M|Zara|Forever 21|Under Armour|Nike|Adidas|Foot Locker|Famous Footwear|DSW|Skechers|
      Payless|New Balance|Reebok|Crocs|Timberland|UGG|Victoria's Secret|American Eagle|Aerie|Hollister|
      Abercrombie|Aeropostale|Hot Topic|Torrid|Lane Bryant|Banana Republic|J.Crew|Ann Taylor|Levi's|
      Calvin Klein|Tommy Hilfiger|Ralph Lauren|Michael Kors|Kate Spade|Tory Burch|Louis Vuitton|Gucci|Chanel|
      Burberry|Lululemon|Athleta|Fabletics|Patagonia|North Face|Columbia Sportswear|Eddie Bauer|L.L.Bean|
      Lands' End|Carhartt|Duluth Trading|Men's Wearhouse|Jos A Bank|Brooks Brothers|Bonobos|Everlane|Uniqlo|
      Primark|Urban Outfitters|Anthropologie|Free People|Zumiez|PacSun|Tilly's|Maurices|rue21|Francesca's|
      Chico's|White House Black Market|Talbots|J.Jill|Citi Trends|Children's Place|Carter's|OshKosh|Gymboree|
      Plato's Closet|Buffalo Exchange|ThredUp|Poshmark|Depop|Shein|Fashion Nova|ASOS|Boohoo|Zappos|Allbirds|
      Stitch Fix|Rent the Runway|Kay Jewelers|Zales|Jared Jewelers|Pandora Jewelry|Tiffany & Co|Swarovski|
      Claire's|Sunglass Hut|Ray-Ban|Oakley|Fanatics|David's Bridal|Shoe Carnival|Rack Room Shoes|Finish Line|
      JD Sports|Champs Sports|Steve Madden|Birkenstock|Dr Martens|Red Wing Shoes|Boot Barn|Vineyard Vines|
      Spanx|SKIMS|Samsonite|Vera Bradley|Cole Haan|Burlington|Ross Dress for Less|Nordstrom Rack|Shoe Show|
      Lucky Brand|Alo Yoga`,
    words: `Gap|Pink|Express|Guess|Coach|Buckle|Justice|Rainbow|Journeys|Vans|Converse|Puma|Loft|Fossil|Lids|
      Ross|Aldo`,
  },
  {
    names: ['Shopping', 'Household'],
    things: `electronics|new phone|iphone|phone case|phone charger|charger|headphones|earbuds|airpods|laptop|
      computer|tablet|ipad|smartwatch|apple watch|tv|television|monitor|printer|printer ink|keyboard|
      camera|book|magazine|toy|lego set|sporting goods|tent|camping gear|bike|bicycle|basketball|
      golf clubs|craft supplies|yarn|fabric|office supplies|notebook|stationery|luggage|suitcase|backpack|
      umbrella|dollar store|thrift store|online order|bookstore|flea market|computer mouse|wireless mouse|
      toy car|toy truck`,
    shops: `Amazon|Walmart|Target|Best Buy|eBay|Etsy|Temu|AliExpress|Dollar General|Dollar Tree|Family Dollar|
      Five Below|Ollie's Bargain|99 Cents Only|Kohl's|Macy's|JCPenney|Nordstrom|Bloomingdale's|Dillard's|
      Belk|Sears|Kmart|Saks Fifth Avenue|Neiman Marcus|Boscov's|Von Maur|TJ Maxx|Marshalls|Staples|
      Office Depot|OfficeMax|GameStop|Michaels|Hobby Lobby|JOANN|Party City|Barnes & Noble|Books-A-Million|
      Half Price Books|ThriftBooks|Goodwill|Salvation Army|Value Village|Apple Store|Microsoft Store|Samsung|
      Micro Center|B&H Photo|Newegg|RadioShack|Batteries Plus|Dick's Sporting Goods|REI|Academy Sports|
      Bass Pro|Cabela's|Big 5|Hibbett|Play It Again Sports|Sportsman's Warehouse|Scheels|Golf Galaxy|
      PGA Tour Superstore|Toys R Us|Build-A-Bear|American Girl|Disney Store|Guitar Center|Sweetwater|QVC|HSN|
      Groupon|Mercari|OfferUp|Facebook Marketplace|Craigslist|StockX|Rakuten|Ocean State Job Lot|Bealls|
      Duty Free|Argos|John Lewis|Marks & Spencer|Daiso|Miniso|Muji|Fry's Electronics|P.C. Richard|Logitech|
      Lenovo|Spirit Halloween|Sam Ash|Brookstone|Spencer's|ABC Warehouse|Bi-Mart|Bose|Bricks & Minifigs|
      Christmas Tree Shops|DGX|Dunham's Sports|Eastern Mountain Sports|FYE|Forman Mills|Gabe's|Gander Outdoors|
      Gordmans|Habitat ReStore|HobbyTown|Hudson News|Kinokuniya|Macy's Backstage|Navy Exchange|Paper Source|
      Pop Mart|pOpshelf|Saks Off 5th|Savers|Shopko|Sony|B&H`,
    words: `Apple|Lego|Dell|Wish|Goat`,
  },
  {
    names: ['Entertainment', 'Fun'],
    things: `movie|movie ticket|cinema|movie theater|theater|theatre|concert|concert ticket|ticket|game|video game|
      bowling|arcade|mini golf|golf|green fees|show|comedy show|museum|zoo|amusement park|theme park|
      water park|festival|fair|musical|opera|ballet|football game|baseball game|basketball game|hockey game|
      soccer game|karaoke|nightclub|casino|lottery|lottery ticket|scratch ticket|scratch off|poker|laser tag|
      escape room|trampoline park|ski pass|lift ticket|ice skating|fishing license|national park|state park|
      botanical garden|aquarium|board game|bowling alley|vinyl`,
    shops: `AMC Theatres|AMC|Regal Cinemas|Cinemark|Marcus Theatres|Harkins|Alamo Drafthouse|Landmark Theatres|
      Cinepolis|Showcase Cinemas|Fandango|MoviePass|Ticketmaster|StubHub|SeatGeek|Vivid Seats|Eventbrite|
      Live Nation|Dave & Buster's|Chuck E Cheese|Main Event|Bowlero|Round1|Topgolf|Drive Shack|K1 Speed|
      Sky Zone|Urban Air|iFLY|Six Flags|Cedar Point|SeaWorld|Busch Gardens|Universal Studios|Disneyland|
      Disney World|LEGOLAND|Knott's Berry Farm|Hersheypark|Dollywood|Kings Island|PlayStation|
      PlayStation Store|Xbox|Nintendo|Epic Games|Roblox|Fortnite|Minecraft|Redbox|Google Play|iTunes|
      DraftKings|FanDuel|BetMGM|PrizePicks|Powerball|Mega Millions|Epic Pass|Ikon Pass|Madame Tussauds|
      Painting with a Twist|Cirque du Soleil|Altitude Trampoline|Atom Tickets|B&B Theatres|Caribbean Cinemas|
      Century Theatres|Color Me Mine|Escapology|Family Video|IPIC Theaters|Kids Empire|LEGO Discovery Center|
      Lucky Strike|Movie Tavern|Pinstripes|Puttshack|Reading Cinemas|Ripley's|TickPick|Universal Orlando|
      Madison Square Garden`,
    words: `Regal|Steam`,
  },
  {
    names: ['Travel', 'Vacation'],
    things: `hotel|hotel room|motel|hostel|resort|flight|airfare|airline|plane ticket|baggage fee|bag fee|
      checked bag|rental car|rent a car|car rental|vacation|cruise|travel|passport|campsite|campground|
      rv park|timeshare|souvenir|airline ticket|flight ticket|plane fare|airport parking|inn|suites|lodge|
      bed and breakfast|airways`,
    shops: `Marriott|Hilton|Hyatt|Holiday Inn|Hampton Inn|Comfort Inn|Days Inn|Super 8|Motel 6|Best Western|
      Travelodge|Quality Inn|Econo Lodge|Hilton Garden Inn|Fairfield Inn|Residence Inn|Extended Stay America|
      Rodeway Inn|Ramada|Country Inn & Suites|Sleep Inn|Courtyard by Marriott|Red Roof Inn|Homewood Suites|
      La Quinta|Crowne Plaza|Embassy Suites|Staybridge Suites|Candlewood Suites|TownePlace Suites|Sheraton|
      Westin|Ritz-Carlton|Four Seasons|DoubleTree|Home2 Suites|SpringHill Suites|Wyndham|Howard Johnson|
      Baymont|Microtel|Drury Inn|Omni Hotel|Kimpton|Fairmont Hotel|Great Wolf Lodge|KOA|Airbnb|Vrbo|
      Booking.com|Expedia|Hotels.com|Priceline|Orbitz|Travelocity|Hotwire|CheapTickets|Trivago|Agoda|
      TripAdvisor|Viator|GetYourGuide|Costco Travel|Enterprise Rent-A-Car|Enterprise Car Rental|Hertz|Avis|
      Budget Rent a Car|Alamo Rent a Car|National Car Rental|Thrifty Car Rental|Dollar Rent a Car|
      Dollar Car Rental|Sixt|Turo|Delta Air Lines|American Airlines|United Airlines|Southwest Airlines|JetBlue|
      Alaska Airlines|Spirit Airlines|Frontier Airlines|Allegiant Air|Hawaiian Airlines|Sun Country|
      Breeze Airways|Avelo|Air Canada|WestJet|British Airways|Lufthansa|Air France|KLM|Emirates|
      Qatar Airways|Ryanair|EasyJet|Virgin Atlantic|Aeromexico|Volaris|Amtrak|Greyhound|Megabus|FlixBus|
      Carnival Cruise|Royal Caribbean|Norwegian Cruise Line|Princess Cruises|TSA PreCheck|Global Entry|
      Hostelworld|AC Hotel|Aloft Hotel|AmericInn|Americas Best Value Inn|Cambria Hotel|Clarion|Cobblestone Inn|
      Delta Hotels|Four Points|Fox Rent A Car|Hyatt Place|Hyatt Regency|InterContinental Hotel|Knights Inn|
      Red Lion|Tru by Hilton|Turkish Airlines`,
    words: `Enterprise|Alamo|Thrifty|Delta|United|Southwest|Hopper|Kayak|Hampton|Trip`,
  },
  {
    names: ['Insurance'],
    things: `insurance|car insurance|auto insurance|home insurance|homeowners insurance|renters insurance|
      life insurance|health insurance|dental insurance|travel insurance|insurance premium|insurance deductible`,
    shops: `Geico|State Farm|Allstate|USAA|Liberty Mutual|Farmers Insurance|Nationwide Insurance|
      Progressive Insurance|American Family Insurance|Travelers Insurance|Erie Insurance|MetLife|Prudential|
      Mutual of Omaha|New York Life|Northwestern Mutual|MassMutual|Guardian Life|Aflac|Allianz|Root Insurance|
      Lemonade Insurance|Esurance|Mercury Insurance|Amica|Auto-Owners|Farm Bureau|Safeco|Kemper|
      National General|Direct Auto|Freeway Insurance|Dairyland|Shelter Insurance|Country Financial|Chubb|
      Hagerty|Blue Cross|Blue Cross Blue Shield|Blue Shield|Aetna|Cigna|Humana|UnitedHealthcare|Oscar Health|
      Molina Healthcare|Ambetter|Delta Dental|VSP|Policygenius|Lincoln Financial|Transamerica|Primerica|
      Colonial Penn|Globe Life|Asurion|SquareTrade|AppleCare|A-MAX Auto Insurance|AAA Insurance|Bankers Life|
      Bristol West|Estrella Insurance|Fred Loya|Goosehead|Grange Insurance|Infinity Insurance|Plymouth Rock|
      State Auto|Texas Farm Bureau|The Hartford|General Insurance`,
    words: `Progressive|Nationwide|Travelers|Anthem|Hartford`,
  },
  {
    names: ['Childcare', 'Kids'],
    things: `daycare|child care|babysitter|babysitting|nanny|diapers|baby formula|baby food|baby wipes|baby clothes|
      stroller|car seat|crib|preschool|after school care|summer camp|child support|pacifier|baby bottle`,
    shops: `KinderCare|Bright Horizons|La Petite Academy|Primrose School|Goddard School|Tutor Time|Childtime|
      Kids R Kids|Learning Experience|Kiddie Academy|Lightbridge Academy|Montessori|Care.com|Sittercity|
      Buy Buy Baby|Pampers|Huggies|Similac|Enfamil|Once Upon a Child|Babylist|Girl Scouts|Boy Scouts|
      Cadence Academy|Chesterbrook Academy|Childcare Network|Children's Courtyard|Guidepost Montessori|Merryhill|
      New Horizon Academy|YMCA Child Care`,
  },
  {
    names: ['Education'],
    things: `tuition|textbook|school supplies|school lunch|school fees|school|college|university|course|
      online course|class|art class|cooking class|workshop|seminar|tutor|tutoring|student loan|exam fee|
      certification|field trip|piano lesson|music lesson|guitar lesson|driving lesson|academy`,
    shops: `Kumon|Mathnasium|Sylvan Learning|Huntington Learning|Coursera|Udemy|edX|Udacity|Pluralsight|Codecademy|
      Chegg|Quizlet|Course Hero|Outschool|Varsity Tutors|Wyzant|Princeton Review|Kaplan|College Board|
      University of Phoenix|DeVry University|Southern New Hampshire University|Western Governors University|
      Navient|Nelnet|Sallie Mae|MOHELA|Aidvantage|Scholastic|School of Rock|Code Ninjas|Lakeshore Learning|
      Bach to Rock|Best Brains|C2 Education|ECPI University|Empire Beauty School|Grand Canyon University|
      Liberty University|Purdue Global|Rasmussen University|Russian School of Mathematics|Strayer University`,
  },
  {
    names: ['Gifts', 'Giving'],
    things: `gift|birthday gift|christmas gift|wedding gift|gift card|gift wrap|present|birthday present|
      christmas present|donation|donated|charity|flowers|bouquet|greeting card|birthday card|church|tithe|
      offering|fundraiser|gift basket|valentines gift|wedding present|rose|florist|temple|mosque|synagogue`,
    shops: `Hallmark|Edible Arrangements|1-800-Flowers|FTD|Teleflora|ProFlowers|Harry & David|Hickory Farms|
      Shari's Berries|American Greetings|Shutterfly|Things Remembered|Red Cross|UNICEF|St Jude|United Way|
      Feeding America|World Vision|Doctors Without Borders|Habitat for Humanity|Make-A-Wish|ASPCA|
      Humane Society|GoFundMe|March of Dimes|American Heart Association|American Cancer Society|Wounded Warrior|
      BoxLunch|Personalization Mall|Snapfish|Vistaprint|Zazzle`,
  },
  {
    names: ['Shipping', 'Postage', 'Shopping'],
    things: `shipping|postage|stamps|post office|shipping label`,
    shops: `USPS|UPS|UPS Store|FedEx|DHL|Stamps.com|PostNet|Royal Mail|Canada Post|Pak Mail|Pirate Ship`,
  },
  {
    names: ['Fees', 'Bank fees', 'Bills'],
    things: `bank fee|atm fee|late fee|overdraft|overdraft fee|service charge|interest charge|annual fee|wire fee|
      foreign transaction fee|monthly maintenance fee|credit card interest|interest payment|finance charge|
      bank charge|interest`,
  },
  {
    names: ['Taxes', 'Tax'],
    things: `tax|taxes|income tax|property tax|tax bill|tax prep|tax preparation|accountant|cpa|tax preparer`,
    shops: `H&R Block|TurboTax|Jackson Hewitt|Liberty Tax|TaxAct|FreeTaxUSA|IRS`,
  },
];

const bare = (s) =>
  s
    .toLocaleLowerCase('en-US')
    .replace(/['’.]/g, '')
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' plus ')
    .match(/[\p{L}\p{N}]+/gu) ?? [];
// Names are compared without their spaces, because speech recognition writes "Door Dash" and "Home Goods" either way.
const joined = (s) => bare(s).join('');
export const listed = (s = '') =>
  s
    .split('|')
    .map((name) => name.trim())
    .filter(Boolean);
const plural = (s) =>
  /[^aeiou]y$/.test(s)
    ? `${s.slice(0, -1)}ies`
    : s + (/(?:s|x|z|ch|sh|mato|tato)$/.test(s) ? 'es' : 's');
/** Joined name → the names of its group. */
const KNOWN = new Map(),
  WORDS = new Map();
/** Joined names. */
const SHOPS = new Set(),
  FOODS = new Set();
for (const { names, things, foods, shops, words } of GROUPS) {
  const add = (name) => {
    const s = joined(name);
    for (const one of [s, plural(s)]) if (!KNOWN.has(one)) KNOWN.set(one, names);
    return s;
  };
  for (const name of listed(things)) add(name);
  for (const name of listed(foods)) FOODS.add(add(name)).add(plural(joined(name)));
  for (const name of listed(shops)) SHOPS.add(add(name));
  for (const name of listed(words)) {
    WORDS.set(joined(name), names);
    SHOPS.add(joined(name));
  }
}
const LONGEST = 6; // words in a name
const DINING = KNOWN.get('restaurant');
/** They sell all sorts of things, and some have a pharmacy or a gas station. */
const STORES = new Set([KNOWN.get('supermarket'), KNOWN.get('walmart')]);

/** The longest shop or thing in a name, the last one of two: a "Shell Shock Diner" is a diner. */
function longest(words) {
  let best;
  for (let i = 0; i < words.length; i++) {
    let s = '';
    for (let end = i + 1; end <= Math.min(words.length, i + LONGEST); end++) {
      s += words[end - 1];
      if (s.length >= (best?.word.length ?? 0) && KNOWN.has(s))
        best = { names: KNOWN.get(s), word: s, end };
    }
  }
  return best;
}
/**
 * The group a text belongs to.
 *
 * @param {{shop?: boolean, place?: boolean}} [as] shop: it may be one of the shops named like a word. place: it is
 *   where the money was spent, not what on.
 * @returns {{names: string[], word: string} | undefined}
 */
export function starterGroup(text, { shop = true, place = false } = {}) {
  const words = bare(text);
  let best = longest(words);
  if (best && SHOPS.has(best.word) && STORES.has(best.names)) {
    // A department counts for what it is: "Kroger Pharmacy", "Costco Tire Center".
    const inside = longest(words.slice(best.end));
    if (inside && inside.names !== DINING) best = inside;
  }
  if (best) return place && FOODS.has(best.word) ? { ...best, names: DINING } : best;
  for (let n = shop ? Math.min(words.length, LONGEST) : 0; n; n--) {
    const s = words.slice(0, n).join('');
    if (WORDS.has(s)) return { names: WORDS.get(s), word: s };
  }
}

/** True for the name of a shop or a service, and not of a thing: Netflix, not coffee. */
export const isShop = (text) => SHOPS.has(joined(text));

/** What is never counted: in "got 40 gas" and "got 5 Starbucks" the number is the price, in "got 12 eggs" it is not. */
const MASS = new Set(
  'gas gasoline fuel petrol diesel groceries food lunch dinner breakfast brunch supper pizza takeout coffee sushi beer wine parking hardware lumber paint furniture rent electricity internet wifi medicine yoga makeup clothes clothing insurance daycare tuition laundry'.split(
    ' '
  )
);
export function notCounted(text) {
  const words = bare(text).slice(0, LONGEST);
  return MASS.has(words[0]) || words.some((_, i) => SHOPS.has(words.slice(0, i + 1).join('')));
}
