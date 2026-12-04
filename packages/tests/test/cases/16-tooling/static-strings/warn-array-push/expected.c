#include "runtime.h"

static Array_string tags = {.data = NULL, .length = 0, .capacity = 0};

void add_string(String s) {
    String _arg_0 = tsc_string_concat(STR_LIT("tag: "), s);
    tsc_array_push_string(&tags, tsc_string_concat(STR_LIT("tag: "), s));
    tsc_string_release(_arg_0);
}

void _tsc_main(void) {
    add_string(STR_LIT("x"));
    tsc_out_string(tags.data[0]);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
