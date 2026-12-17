import {expect,it} from 'vitest';
import {questionRequest,requestedLanguage,reviewTranslation} from '../localized-reply';
import {parseBrief,type NormalizedOpportunity} from '../contracts';
const inquiry={contactEmail:'buyer@example.invalid',details:{reply_language:'es'},message:'¿Se puede usar Studio?'} as unknown as NormalizedOpportunity;
const brief=parseBrief({businessName:'Komendly',facts:['Studio edits videos.']});
const response={language:'es',translationCertain:true,englishQuestion:'Can I use Studio?',englishAnswer:'Studio edits videos.'};
it('uses the requested language with bilingual owner context only when translation is confirmed',()=>{
  expect(questionRequest('Komendly',brief,inquiry).system).toContain('Spanish');
  expect(reviewTranslation(response,brief,inquiry,'Studio\nStudio edita videos.')).toMatchObject({handoff:null,gloss:{language:'es'}});
  for (const variant of [null,{...response,translationCertain:false},{...response,language:'en'},{...response,englishQuestion:'How much does it cost?'}]) expect(reviewTranslation(variant,brief,inquiry,'Studio\nStudio edita videos.').handoff).toBeTruthy();
  expect(requestedLanguage('toString')).toBeNull();
  expect(reviewTranslation(response,brief,inquiry,'Studio\nStudio edits videos.').handoff).toBeTruthy();
  expect(reviewTranslation(response,brief,inquiry,'Studio\nSon 55 €').handoff).toBeTruthy();
});
