#include "runtime.h"

static Array_string tags = {.data = NULL, .length = 0, .capacity = 0};

void fill_i32_string(int32_t i, String s) {
    { String *_tsc_ptr_2 = &(tags.data[i]); String _tsc_tmp = tsc_string_concat(STR_LIT("tag: "), s); tsc_string_release(*_tsc_ptr_2); *_tsc_ptr_2 = _tsc_tmp; }
}

void _tsc_main(void) {
    fill_i32_string(0, STR_LIT("x"));
    tsc_out_string(tags.data[0]);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT(""), STR_LIT(""), STR_LIT("")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_1, _lit_0, 3 * sizeof(String));
    tags = (Array_string){.data = _d_1, .length = 3, .capacity = 3};
    _tsc_main();
    return 0;
}
