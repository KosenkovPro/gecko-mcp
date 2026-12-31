const test=require("node:test");
const assert=require("node:assert/strict");
const {languages,languageNames,resolveLanguage}=require("../extension/languages");
test("locale matching handles scripts, regions and English fallback",()=>{
  for(const [input,lang] of [["ru_RU","ru"],["zh","zh-Hans"],["zh-HK","zh-Hant"],["zh-TW","zh-Hant"],["zh-Hans-TW","zh-Hans"],["pt-BR","pt"],["??","en"],["sv-SE","en"],[null,"en"]])
    assert.equal(resolveLanguage(input),lang);
});
test("all sidebar translations have the same keys",()=>{
  assert.equal(Object.keys(languages).length,15);
  for(const [code,table] of Object.entries(languages)){
    assert.equal(resolveLanguage(code),code);
    assert(languageNames[code]);
    assert.deepEqual(Object.keys(table),Object.keys(languages.en));
    assert(Object.values(table).every(value=>value.trim()));
  }
});
