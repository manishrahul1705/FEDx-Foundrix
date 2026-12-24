// Business field labels for the bounded voice forms.
const labels={"lotId": ["லாட் ID", "लॉट ID", "Lot ID"], "heatId": ["ஹீட் ID", "हीट ID", "Heat ID"], "materialType": ["மூலப்பொருள் வகை", "सामग्री प्रकार", "Material type"], "receivedKg": ["பெற்ற எடை kg", "प्राप्त वजन kg", "Received kg"], "costPerKg": ["விலை ரூபாய்/kg", "दर रुपये/kg", "Cost INR/kg"], "supplier": ["சப்ளையர்", "सप्लायर", "Supplier"], "truckNo": ["லாரி எண்", "ट्रक नंबर", "Truck number"], "alloyName": ["அலாய் பெயர்", "अलॉय नाम", "Alloy name"], "grade": ["கிரேட்", "ग्रेड", "Grade"], "targetKg": ["திட்ட எடை kg", "लक्षित वजन kg", "Target kg"], "qtyKg": ["அளவு kg", "मात्रा kg", "Quantity kg"], "item": ["பொருள்", "आइटम", "Item"], "customerId": ["வாடிக்கையாளர் ID", "ग्राहक ID", "Customer ID"], "ratePerKg": ["விற்பனை விலை ரூபாய்/kg", "बिक्री दर रुपये/kg", "Rate INR/kg"], "reason": ["காரணம்", "कारण", "Reason"], "target": ["இந்த பேஜ்ல காட்டுற ID", "स्क्रीन पर लक्ष्य ID", "Target ID on this page"], "field": ["மாற்ற வேண்டிய புலம்", "बदलने वाला फ़ील्ड", "Field to change"], "value": ["புதிய மதிப்பு", "नया मान", "New value"], "kind": ["விலை வகை", "कीमत प्रकार", "Price kind"], "key": ["எலிமெண்ட் அல்லது கிரேட்", "तत्व या ग्रेड", "Element or grade"], "price": ["புதிய விலை ரூபாய்/kg", "नई कीमत रुपये/kg", "New price INR/kg"], "lineCount": ["சார்ஜ் லாட்களின் எண்ணிக்கை", "चार्ज लॉट की संख्या", "Number of charge lots"], "feTotal": ["மொத்த Fe சதவீதம்", "कुल Fe प्रतिशत", "Total Fe percent"], "feMetallic": ["உலோக Fe சதவீதம்", "धात्विक Fe प्रतिशत", "Metallic Fe percent"], "severity": ["தீவிரம்", "गंभीरता", "Severity"], "sample_type": ["சாம்பிள் வகை", "नमूना प्रकार", "Sample type"], "deviated": ["டெவியேஷன் குறி", "विचलन चिन्ह", "Deviation flag"], "description": ["விவரம்", "विवरण", "Description"], "standard": ["ஸ்டாண்டர்ட்", "मानक", "Standard"], "status": ["நிலை", "स्थिति", "Status"], "confirmWarnings": ["அசாதாரண மதிப்புகள் உறுதி", "असामान्य मान की पुष्टि", "Unusual values confirmed"], "warning": ["எச்சரிக்கை", "चेतावनी", "Warning"]};
export function formFieldLabel(path,lang='en'){
 const options=path.indexOf(' (');if(options>0)return formFieldLabel(path.slice(0,options),lang)+path.slice(options);
 const index=lang==='ta'?0:lang==='hi'?1:2;const base=path.split('.').at(-1);if(labels[path])return labels[path][index];
 if(/^composition_ranges\./.test(path)){const [,element,bound]=path.split('.');return element+' '+(lang==='ta'?(bound==='0'?'குறைந்த சதவீதம்':'அதிக சதவீதம்'):lang==='hi'?(bound==='0'?'न्यूनतम प्रतिशत':'अधिकतम प्रतिशत'):(bound==='0'?'minimum percent':'maximum percent'));}
 if(/^charge\./.test(path)){const [,i,key]=path.split('.');return (lang==='ta'?'சார்ஜ் ':lang==='hi'?'चार्ज ':'Charge ')+(Number(i)+1)+' '+(labels[key]?.[index]||key);}
 if(labels[base])return labels[base][index];return path.replaceAll('_',' ').replaceAll('.', ' ');
}
export function spokenFormFields(value,lang='en',prefix=''){
 return Object.entries(value||{}).flatMap(([key,v])=>{const path=prefix?prefix+'.'+key:key;if(v!==null&&typeof v==='object'&&Object.keys(v).length)return spokenFormFields(v,lang,path);return formFieldLabel(path,lang)+': '+(v===null?'not provided':typeof v==='object'?JSON.stringify(v):String(v));}).join('; ');
}

// Presentation-only card copy. Never passed to speech, authorization or audit.
const cardText={
 'voice action details':['குரல் செயல் விவரங்கள்','वॉइस कार्रवाई का विवरण'],
 'voice action':['குரல் செயல்','वॉइस कार्रवाई'],
 'action review':['செயல் சரிபார்ப்பு','कार्रवाई की समीक्षा'],
 'say yes or no':['ஆமா இல்லன்னா இல்லை சொல்லுங்க.','हाँ या नहीं बोलिए।'],
 'listening':['கேட்டுக்கிட்டு இருக்கேன்…','सुन रहा हूँ…'],
 'completed':['முடிஞ்சது','पूरा हुआ'],
 'cancelled':['ரத்து செய்யப்பட்டது','रद्द किया गया'],
 'yes':['ஆமா','हाँ'],'no':['இல்லை','नहीं'],'cancel':['ரத்து','रद्द करें'],
 'reply time remaining':['பதில் சொல்ல மீதமுள்ள நேரம்','जवाब देने का बाकी समय'],
 'seconds remaining':['விநாடிகள் மீதம்','सेकंड बाकी'],
 'say your passcode':['உங்கள் அனுமதி குறியீட்டை சொல்லுங்க.','अपना पासकोड बोलिए।'],
 'checking approval':['அனுமதியை சரிபார்க்கிறேன்…','अनुमति की जाँच हो रही है…'],
 'checking confirmation':['பதிலை சரிபார்க்கிறேன்…','जवाब की जाँच हो रही है…'],
 'starting confirmation microphone':['பதில் கேட்க மைக்கை தொடங்குறேன்…','जवाब के लिए माइक शुरू हो रहा है…'],
 'no reply — action not done':['பதில் வரல — செயல் செய்யல.','जवाब नहीं मिला — कार्रवाई नहीं हुई।'],
 'approval refused':['அனுமதி கிடைக்கல.','अनुमति नहीं मिली।'],
 'confirmation not understood; action not executed':['பதில் புரியல — செயல் செய்யல.','जवाब समझ नहीं आया — कार्रवाई नहीं हुई।'],
 'mic not available — tap yes or no':['மைக் கிடைக்கல — ஆமா அல்லது இல்லை தொடுங்க.','माइक उपलब्ध नहीं — हाँ या नहीं दबाइए।'],
};
export function voiceCardText(value,lang='en'){
 const text=String(value??'');const index=lang==='ta'?0:lang==='hi'?1:-1;if(index<0)return text;
 const key=text.trim().replace(/[…!?.।]+$/u,'').toLowerCase();
 const exact=cardText[key]?.[index];if(exact)return exact;
 const word=text.match(/^Say (DELETE|RESET|CLEAR|OVERRIDE)[.!?]*$/i)?.[1]?.toUpperCase();
 return word?(lang==='ta'?word+' சொல்லுங்க.':word+' बोलिए।'):text;
}
export function voiceCardExecuting(seconds,lang='en'){
 return lang==='ta'?`${seconds} விநாடியில செய்கிறேன்`:lang==='hi'?`${seconds} सेकंड में करेंगे`:`Executing in ${seconds}s`;
}
