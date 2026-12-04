#include "runtime.h"

typedef struct { String text; } Banner;

static Banner b = {0};

String get(void) {
    tsc_string_retain(b.text);
    return b.text;
}

void _tsc_main(void) {
    tsc_out_string(get());
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    b = (Banner){ .text = tsc_string_concat(STR_LIT("v"), STR_LIT("1")) };
    _tsc_main();
    return 0;
}
