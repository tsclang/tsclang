#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("Alice"), STR_LIT("Bob")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_1, _lit_0, 2 * sizeof(String));
    Array_string names = {.data = _d_1, .length = 2, .capacity = 2};
    const String first = names.data[0];
    tsc_string_retain(first);
    const String second = names.data[1];
    tsc_string_retain(second);
    tsc_out_string(first);
    tsc_out_ch('\n');
    tsc_out_string(second);
    tsc_out_ch('\n');
    tsc_string_release(second);
    tsc_string_release(first);
    tsc_array_free_string(&names);
    return 0;
}
