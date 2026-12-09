#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("a"), STR_LIT("c")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(4 * sizeof(String));
    memcpy(_d_1, _lit_0, 4 * sizeof(String));
    Array_string arr = {.data = _d_1, .length = 4, .capacity = 4};
    const int32_t idx = (int)tsc_array_last_index_of_string(arr, STR_LIT("a"));
    tsc_out_i32(idx);
    tsc_out_ch('\n');
    tsc_array_free_string(&arr);
    return 0;
}
