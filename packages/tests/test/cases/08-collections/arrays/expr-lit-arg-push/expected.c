#include "runtime.h"

int32_t grow_Array_string(Array_string a) {
    tsc_array_push_string(&a, STR_LIT("d"));
    size_t _ret_0 = a.length;
    tsc_array_free_string(&a);
    return _ret_0;
}

int main(void) {
    TSC_INIT();
    String _lit_3[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c")};
    String *_d_4 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_4, _lit_3, 3 * sizeof(String));
    Array_string _arrlit_5 = {.data = _d_4, .length = 3, .capacity = 3};
    int32_t _chain_1 = grow_Array_string(_arrlit_5);
    String _tmp_6 = tsc_i32_to_string(_chain_1);
    tsc_out_string(_tmp_6);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_6);
    return 0;
}
