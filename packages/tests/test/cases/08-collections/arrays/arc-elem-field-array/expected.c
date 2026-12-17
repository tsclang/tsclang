#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; String name; } Node;
typedef struct { Node * *data; size_t length; size_t capacity; } Array_Node__;
typedef struct { Array_Node__ kids; } Box;

#define tsc_array_free_Node__(arr) do { Array_Node__ *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) { if (_a_->data[_i_]) { Node_free(_a_->data[_i_]); tsc_arc_release(_a_->data[_i_]); }; } if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Node__(arr, ...) do { Array_Node__ *_a_ = (arr); Node * _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Node **)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Node *)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)
#define tsc_array_set_checked_Node__(arr, idx, val) do { \
    Array_Node__ *_a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ > _a_->length || (size_t)_i_ >= _a_->capacity) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds for write (length %u, capacity %u)\n", _i_, (unsigned)_a_->length, (unsigned)_a_->capacity); exit(1); } \
    Node * _v_ = (val); \
    if ((size_t)_i_ < _a_->length) { if (_a_->data[_i_]) { Node_free(_a_->data[_i_]); tsc_arc_release(_a_->data[_i_]); } } \
    _a_->data[_i_] = _v_; \
    if ((size_t)_i_ == _a_->length) _a_->length++; \
} while(0)

static Node Node_new(String n) {
    Node self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void Node_free(Node *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

static Box Box_new(void) {
    Box self = {0};
    tsc_array_free_Node__(&self.kids);
    self.kids = (Array_Node__){0};
    return self;
}

static void Box_free(Box *self) {
    if (!self) return;
    tsc_array_free_Node__(&self->kids);
}

void probe(void) {
    Box b = Box_new();
    Node *_tsc_arc_0 = tsc_arc_alloc(sizeof(Node));
    *_tsc_arc_0 = Node_new(STR_LIT("a"));
    _tsc_arc_0->_refcount = 1;
    tsc_array_push_Node__(&b.kids, _tsc_arc_0);
    Node *_tsc_arc_1 = tsc_arc_alloc(sizeof(Node));
    *_tsc_arc_1 = Node_new(STR_LIT("b"));
    _tsc_arc_1->_refcount = 1;
    tsc_array_push_Node__(&b.kids, _tsc_arc_1);
    Node *_tsc_arc_2 = tsc_arc_alloc(sizeof(Node));
    *_tsc_arc_2 = Node_new(STR_LIT("c"));
    _tsc_arc_2->_refcount = 1;
    { Node * _tsc_tmp = _tsc_arc_2; tsc_array_set_checked_Node__(&b.kids, 0, _tsc_tmp); }
    tsc_out_u64((uint64_t)b.kids.length);
    tsc_out_ch('\n');
    tsc_out_string(b.kids.data[0]->name);
    tsc_out_ch('\n');
    tsc_out_string(b.kids.data[1]->name);
    tsc_out_ch('\n');
    Box_free(&b);
}

int main(void) {
    TSC_INIT();
    (void)printf("before_arcs=%u before_strs=%u\n", (unsigned)tsc_debug_live_arcs(), (unsigned)tsc_debug_live_strings());
    probe();
    (void)printf("after_arcs=%u after_strs=%u\n", (unsigned)tsc_debug_live_arcs(), (unsigned)tsc_debug_live_strings());
    return 0;
}
