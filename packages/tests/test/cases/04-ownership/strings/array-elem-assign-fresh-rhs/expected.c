#include "runtime.h"

#define tsc_array_create_string(cap) ({ size_t _c_ = (size_t)(cap); String *_d_ = (String*)_tsc_arr_data_alloc(_c_ * sizeof(String)); (Array_string){ .data = _d_, .length = 0, .capacity = _c_ }; })

void use(void) {
    Array_string arr = tsc_array_create_string(0);
    tsc_array_push_string(&arr, STR_LIT("x"));
    { String *_tsc_ptr_0 = &(arr.data[0]); String _tsc_tmp = tsc_string_concat(STR_LIT("a"), STR_LIT("b")); tsc_string_release(*_tsc_ptr_0); *_tsc_ptr_0 = _tsc_tmp; }
    tsc_out_string(arr.data[0]);
    tsc_out_ch('\n');
    tsc_array_free_string(&arr);
}

int main(void) {
    TSC_INIT();
    use();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
