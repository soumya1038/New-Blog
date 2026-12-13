const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { test } = require('node:test');
const { hostTemplate, categoryPayload, canonicalHash } = require('../utils/catalogSchemaRules');
const { compileListing } = require('../services/catalogListingCompiler');
const { extractSuggestions, identity, rankMatches, gtin, planQuestions } = require('../utils/catalogApieIntelligence');
const ocr = require('../services/catalogApieOcrService');
const { extraction, pairs } = require('./apieIntelligenceFixtures');

const schema = categoryKey => ({ categoryKey, version:1, payload:categoryPayload(hostTemplate(categoryKey)) });
const notes = text => ({ text, method:'notes', version:'fixture-v1', hash:canonicalHash(text) });
const metrics = (tp, fp, fn) => ({ tp, fp, fn, precision:tp/(tp+fp), recall:tp/(tp+fn) });
const score = (truth, predicted, counts) => {
  for (const [key, value] of Object.entries(predicted)) {
    if (Object.hasOwn(truth,key) && truth[key] === value) counts[0]++;
    else counts[1]++;
  }
  for (const [key, value] of Object.entries(truth)) if (!Object.hasOwn(predicted,key) || predicted[key] !== value) counts[2]++;
};

test('synthetic extraction measures exact typed values, abstention and provenance', t => {
  const all = [0,0,0], byCategory = {};
  for (const [category,text,truth] of extraction) {
    const output = extractSuggestions(schema(category),[notes(text)]);
    for (const suggestion of output.suggestions) {
      assert.equal(suggestion.provenance.sourceHash,canonicalHash(text));
      assert.ok(text.includes(suggestion.provenance.excerpt));
      assert.ok(suggestion.provenance.location && suggestion.uncertainty && suggestion.explanation);
    }
    const predicted = Object.fromEntries(output.suggestions.map(row => [row.field,row.value]));
    score(truth,predicted,all);
    score(truth,predicted,byCategory[category] ??= [0,0,0]);
  }
  const actual = metrics(...all);
  t.diagnostic(JSON.stringify({ cases:extraction.length, ...actual,
    slices:Object.fromEntries(Object.entries(byCategory).map(([k,v])=>[k,metrics(...v)])) }));
  assert.ok(actual.precision >= 0.9 && actual.recall >= 0.7);
  const guarded = schema('notebook');
  guarded.payload.fields.push({ key:'signed', label:'Signed', type:'boolean', scope:'product', required:false },
    { key:'rating', label:'Rating', type:'number', min:0, max:5, scope:'product', required:false },
    { key:'proof', label:'Safety proof', type:'text', minLength:3,maxLength:40,scope:'product',required:true,evidenceRequired:true });
  const output = extractSuggestions(guarded,[notes('Signed: no\nRating: 0\nSafety proof: Here it is\nPage count: 96'),notes('Page count: 144')]);
  assert.deepEqual(output.suggestions.map(row=>[row.field,row.value]),[['signed',false],['rating',0]]);
  assert.deepEqual(output.issues.map(row=>row.code),['CONFLICT']);
});

const coverAlternatives = [
  'Hardcover vs Softcover',
  'Hardcover VS. Softcover',
  'Hardcover vs.Softcover',
  'Hardcover versus Softcover',
  'Hardcover or Softcover',
  'Either hardcover or softcover',
  'Choose between hardcover and softcover',
  'One of: hardcover, softcover',
  'Hardcover / Softcover',
  'Hardcover | Softcover',
];

test('single-value extraction flags explicit alternatives with original source provenance', () => {
  const shape = schema('notebook');
  for (const [label, field, value] of [
    ...coverAlternatives.map(value => ['Cover type', 'coverType', value]),
    ['Page count', 'pageCount', '96 vs 144'],
  ]) {
    const source = notes(label + ': ' + value);
    const result = extractSuggestions(shape, [source]);
    assert.deepEqual(result.suggestions, [], value);
    const [issue] = result.issues;
    assert.equal(issue?.field, field, value);
    assert.equal(issue.code, 'UNCERTAIN_SOURCE', value);
    assert.equal(issue.reason, 'AMBIGUOUS_VALUE', value);
    assert.equal(issue.provenance.sourceHash, source.hash);
    assert.equal(issue.provenance.sourceVersion, source.version);
    assert.ok(issue.provenance.extractorVersion);
    assert.equal(issue.provenance.excerpt, source.text);
    assert.equal(issue.provenance.location, 'Line 1');
  }
  const correctedPlusAmbiguous = extractSuggestions(shape, [
    notes('Cover type: Hardcover'), notes('Cover type: Softcover versus Hardcover'),
  ]);
  assert.deepEqual(correctedPlusAmbiguous.suggestions, []);
  assert.equal(correctedPlusAmbiguous.issues[0].reason, 'AMBIGUOUS_VALUE');
});

test('compiler leaves confirmed alternatives unresolved and keeps legitimate compounds and prose', () => {
  const title = 'Hardcover vs. Softcover Field Guide';
  const description = 'Choose between pencil and pen for notes. The guide compares ruled versus plain pages.';
  const confirmed = (field, value) => ({ id:field, field, value, source:'seller_confirmed' });
  const compile = (category, field, value) => compileListing({
    schema:schema(category), current:true, draftId:'fixture', revision:1, asOf:new Date('2026-01-01Z'),
    claims:[confirmed('title', title), confirmed('description', description), confirmed(field, value)],
  });
  for (const [field, value] of [
    ...coverAlternatives.map(value => ['coverType', value]),
    ['pageCount', '96 vs 144'],
  ]) {
    const result = compile('notebook', field, value);
    assert.equal(result.eligible, false, value);
    assert.deepEqual(result.diagnostics.map(row => [row.field, row.code]), [[field, 'AMBIGUOUS_VALUE']], value);
    assert.ok(result.questions.some(row => row.field === field && row.reason === 'AMBIGUOUS_VALUE'));
    assert.deepEqual(result.resolvedFacts.map(row => row.value), [title, description], value);
  }
  for (const material of ['Paper and linen', '60% cotton / 40% linen', 'Cotton + linen', 'Paper, cotton and linen']) {
    const result = compile('handmade-bookmark', 'material', material);
    assert.equal(result.eligible, true, material);
    assert.equal(result.resolvedFacts.find(row => row.field === 'material')?.value, material);
    assert.equal(extractSuggestions(schema('handmade-bookmark'), [notes('Material: ' + material)]).suggestions[0]?.value, material);
  }
  assert.equal(compile('notebook', 'coverType', 'Hardcover').eligible, true);
  assert.deepEqual(extractSuggestions(schema('notebook'), [notes('Title: ' + title + '\nDescription: ' + description)])
    .suggestions.map(row => row.value), [title, description]);
});

test('synthetic identity measures pair accuracy and top-three candidate recovery', t => {
  let tp=0,fp=0,fn=0,tn=0,top3=0;
  for (const [left,right,positive,options={}] of pairs) {
    const subject=identity({ title:left,categoryKey:'handmade-bookmark',attributes:options.subject });
    const candidate={id:'target',...identity({title:right,categoryKey:options.categoryKey || 'handmade-bookmark',attributes:options.attributes})};
    const found=rankMatches(subject,[candidate]).length>0;
    if (found && positive) tp++;
    else if (found) fp++;
    else if (positive) fn++;
    else tn++;
    if (positive) {
      const decoys=pairs.filter(row=>row[0]!==left && row[1]!==right).slice(0,8).map((row,index)=>
        ({ id:'decoy-'+index, ...identity({title:row[1],categoryKey:'handmade-bookmark'}) }));
      if (rankMatches(subject,[...decoys,candidate]).slice(0,3).some(result=>result.id==='target')) top3++;
    }
  }
  t.diagnostic(JSON.stringify({ pairs:pairs.length,...metrics(tp,fp,fn),tn,accuracy:(tp+tn)/pairs.length,top3Recall:top3/(tp+fn) }));
  assert.ok(tp>=7 && tn>=6);
  assert.equal(gtin('4006381333931'),'04006381333931');
  assert.equal(gtin('4006381333932'),null);
  const a=identity({title:'Unknown reference on a sticker',categoryKey:'notebook',notes:'GTIN: 4006381333931'});
  const b={id:'a',...identity({title:'Ruled field book',categoryKey:'notebook',notes:'GTIN: 4006381333931'})};
  assert.equal(rankMatches(a,[b])[0].id,'a');
  assert.deepEqual(rankMatches(identity({title:'Ruled field book',categoryKey:'notebook',
    notes:'GTIN: 4006381333931\nGTIN: 036000291452'}),[b]),[]);
});

test('dependency and evidence gates remain authoritative in modeled effort comparison', t => {
  const cases = [
    ['notebook','Title: Linen Field Notebook\nDescription: A thread-bound notebook for daily writing and observations.'],
    ['notebook','Title: Linen Field Notebook'],
    ['notebook','Unreadable note'],
    ['handmade-bookmark','Title: Painted Leaf Bookmark\nDescription: A flat paper bookmark with green leaf artwork and rounded edges.'],
    ['handmade-bookmark','Title: Painted Leaf Bookmark\nDescription: Unknown'],
    ['handmade-bookmark','Title: Painted Leaf Bookmark\nDescription: A handmade bookmark made of thick woven cloth with a stitched edge.'],
  ];
  let manual=0,fixed=0,adaptive=0;
  for (const [key,text] of cases) {
    const shape=schema(key);
    const result=compileListing({ schema:shape,current:true,draftId:'fixture',revision:0,claims:[],asOf:new Date('2026-01-01Z') });
    const suggestions=extractSuggestions(shape,[notes(text)]).suggestions;
    const plan=planQuestions(shape,result,suggestions);
    assert.equal(result.eligible,false);
    assert.ok(!result.resolvedFacts.length);
    manual+=8;
    const manualCosts = { title:3, description:5 };
    const answered = suggestions.filter(item => Object.hasOwn(manualCosts,item.field));
    fixed += 8 + 1 - answered.reduce((sum,item) => sum + manualCosts[item.field] - 1,0);
    adaptive+=8-(plan.bundle?.estimatedSavings ?? 0);
  }
  t.diagnostic(JSON.stringify({ sessions:cases.length, manual, fixed, adaptive,
    adaptiveReductionVsManual:(manual-adaptive)/manual }));
  assert.ok(adaptive < manual);
  const plain = schema('notebook');
  const unanswered = compileListing({schema:plain,current:true,draftId:'fixture',revision:0,claims:[],asOf:new Date('2026-01-01Z')});
  const split = extractSuggestions(plain,[notes('Title: Linen Field Notebook'),
    notes('Description: A thread-bound notebook for daily writing and observations.')]).suggestions;
  assert.equal(planQuestions(plain,unanswered,split).bundle,null);
  const shape=schema('notebook');
  shape.payload.fields.push({key:'imported',label:'Imported',type:'boolean',scope:'product',required:true},
    {key:'permit',label:'Permit',type:'text',scope:'product',minLength:2,maxLength:18,required:true,
      evidenceRequired:true,condition:{field:'imported',operator:'eq',value:true}});
  const result=compileListing({schema:shape,current:true,draftId:'fixture',revision:0,claims:[],asOf:new Date('2026-01-01Z')});
  assert.equal(planQuestions(shape,result).next.field,'imported');
  assert.equal(planQuestions(shape,result).next.unblocks,1);
  assert.ok(result.diagnostics.some(row=>row.code==='DEPENDENCY_UNRESOLVED' && row.field==='permit'));
});

test('native OCR reads a PNG and the controlled one-page PDF', {
  skip: process.env.CATALOG_APIE_LOCAL_OCR_ENABLED !== 'true' && 'requires the opted-in Windows English OCR adapter',
  timeout:30000,
}, async t => {
  assert.equal(ocr.available(),true);
  const dir=await mkdtemp(join(tmpdir(),'apie-ocr-eval-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const image=join(dir,'specification.png');
  execFileSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',[
      'Add-Type -AssemblyName System.Drawing',
      '$b=[Drawing.Bitmap]::new(1000,320)',
      '$g=[Drawing.Graphics]::FromImage($b)',
      '$g.Clear([Drawing.Color]::White)',
      "$g.DrawString('Page count: 96',[Drawing.Font]::new('Arial',38),[Drawing.Brushes]::Black,[single]30,[single]20)",
      "$g.DrawString('Cover type: Hardcover',[Drawing.Font]::new('Arial',38),[Drawing.Brushes]::Black,[single]30,[single]90)",
      '$b.Save($env:APIE_NATIVE_OCR_FIXTURE,[Drawing.Imaging.ImageFormat]::Png)',
      '$g.Dispose()', '$b.Dispose()',
    ].join('; ')],{env:{...process.env,APIE_NATIVE_OCR_FIXTURE:image},windowsHide:true,timeout:10000});
  const truth={pageCount:96,coverType:'Hardcover'};
  for (const [kind,bytes] of [['png',await readFile(image)],['sample-pdf',ocr.notebookDocument()]]) {
    const { source, warning }=await ocr.recognize(bytes,kind);
    assert.ok(source,warning);
    const actual=Object.fromEntries(extractSuggestions(schema('notebook'),[source]).suggestions.map(row=>[row.field,row.value]));
    const counts=[0,0,0]; score(truth,actual,counts);
    t.diagnostic(JSON.stringify({ source:kind,...metrics(...counts) }));
    assert.deepEqual(actual,truth);
  }
  assert.equal((await ocr.recognize(Buffer.from('not a valid PNG'),'png')).warning,'OCR_UNREADABLE');
});
