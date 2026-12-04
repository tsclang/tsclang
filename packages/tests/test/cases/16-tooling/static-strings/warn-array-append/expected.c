#include "runtime.h"

static Array_string tags = {.data = NULL, .length = 0, .capacity = 0};

void add_string(String s) {
    { String *_tsc_ptr_0 = &(tags.data[tags.length]); String _tsc_tmp = tsc_string_concat(STR_LIT("tag: "), s); tsc_string_retain(_tsc_tmp); tsc_string_release(*_tsc_ptr_0); *_tsc_ptr_0 = _tsc_tmp; }
}

void _tsc_main(void) {
    add_string(STR_LIT("x"));
    tsc_out_string(tsc_array_get_checked_string(tags, 0));
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
