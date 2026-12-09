#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("hello"), STR_LIT("world")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_1, _lit_0, 2 * sizeof(String));
    Array_string arr = {.data = _d_1, .length = 2, .capacity = 2};
    opt_string first = tsc_array_shift_string(&arr);
    tsc_out_str(first.has_value ? first.value.data : "null");
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    tsc_array_free_string(&arr);
    return 0;
}
