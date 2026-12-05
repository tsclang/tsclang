#include "runtime.h"
#include <stdlib.h>

typedef struct { String text; } Banner;

static Banner *b = NULL;

String label(void) {
    tsc_string_retain(b->text);
    return b->text;
}

void _tsc_main(void) {
    tsc_out_string(label());
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    Banner *_heap_0 = (Banner *)tsc_malloc(sizeof(Banner));
    *_heap_0 = (Banner){ .text = tsc_string_concat(STR_LIT("v"), STR_LIT("1")) };
    b = _heap_0;
    _tsc_main();
    return 0;
}
