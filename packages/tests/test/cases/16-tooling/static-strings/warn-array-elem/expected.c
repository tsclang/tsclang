#include "runtime.h"

static String _lit_0[] = {STR_LIT(""), STR_LIT(""), STR_LIT("")};
static Array_string tags = {.data = _lit_0, .length = 3, .capacity = 3};

void fill_i32_string(int32_t i, String s) {
    { String *_tsc_ptr_1 = &(tags.data[i]); String _tsc_tmp = tsc_string_concat(STR_LIT("tag: "), s); tsc_string_retain(_tsc_tmp); tsc_string_release(*_tsc_ptr_1); *_tsc_ptr_1 = _tsc_tmp; }
}

void _tsc_main(void) {
    fill_i32_string(0, STR_LIT("x"));
    tsc_out_string(tags.data[0]);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
