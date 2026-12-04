#include "runtime.h"

typedef struct { String text; } Banner;

static void Banner_free(Banner *self) {
    if (!self) return;
    tsc_string_release(self->text);
}

void _tsc_main(void) {
    Banner b = { .text = tsc_string_concat(STR_LIT("v"), STR_LIT("1")) };
    Banner b2 = { .text = tsc_string_concat(STR_LIT("v"), STR_LIT("1")) };
    tsc_out_string(b.text);
    tsc_out_ch('\n');
    tsc_out_string(b2.text);
    tsc_out_ch('\n');
    Banner_free(&b2);
    Banner_free(&b);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
