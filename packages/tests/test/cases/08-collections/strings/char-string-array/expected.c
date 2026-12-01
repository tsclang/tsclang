#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _arr_data_0[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c")};
    Array_string arr = (Array_string){.data = _arr_data_0, .length = 3, .capacity = 3};
    tsc_out_string(arr.data[0]);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    return 0;
}
